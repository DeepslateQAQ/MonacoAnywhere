/*
 * AtCoder self-test panel.
 *
 * Three small plaintext editors (sample input, expected output, program output)
 * plus Run, Clear and one button per statement sample. The panel is display-only
 * for the site: code and input are posted to the content script, which owns the
 * network call, and the verdict is computed here from the returned process
 * facts. No language session, no providers, no drafts are attached to these
 * models — they are plain text all the way.
 *
 * The panel reports its own height so the overlay can reserve the same amount
 * of page space below the site editor.
 */

import createButton, { type ButtonComponent } from "material/components/button";
import createFab, { type FabComponent } from "material/components/fab";
import createIconButton, { type IconButtonComponent } from "material/components/icon-button";
import * as monaco from "monaco-editor";

import {
  ATCODER_CUSTOM_TEST_TEXT_LIMIT,
  type EditorToContent,
  type SiteId,
  type SiteSelfTestFailure,
  type SiteSelfTestOutcome,
  type SiteSelfTestResult,
  type SiteSelfTestSample
} from "../shared/site-protocol.js";
import { applyUiTheme, stopFollowingSystem } from "../ui/editor-accent.js";
import { t, type MessageKey } from "../ui/i18n.js";
import { el } from "../ui/primitives.js";
import { diffOutputLines } from "./output-diff.js";
import { judgeSelfTest, type SelfTestVerdict } from "./selftest-verdict.js";

export interface SelfTestPanel {
  setSite(site: SiteId | null): void;
  setSamples(samples: readonly SiteSelfTestSample[]): void;
  showResult(outcome: SiteSelfTestOutcome): void;
  refreshLabels(): void;
  setFontFamily(fontFamily: string): void;
  setTabSize(tabSize: number): void;
  setTheme(tone: "light" | "dark", editorTheme: string): void;
  dispose(): void;
}

export interface SelfTestPanelOptions {
  readonly root: HTMLElement;
  readonly post: (message: EditorToContent) => void;
  readonly getSource: () => string;
  readonly getFontFamily: () => string;
  readonly getTabSize: () => number;
}

/** Sites whose self-test the content script can serve. */
const PANEL_SITES: readonly SiteId[] = ["atcoder", "hydro"];
const SELFTEST_MODEL_ROOT = "inmemory://monacoanywhere/selftest/";
const WATCHDOG_MS = 75_000;
const COLLAPSE_DURATION_MS = 180;
const TEXT_ENCODER = new TextEncoder();

const VERDICT_LABELS: Readonly<Record<SelfTestVerdict, MessageKey>> = {
  accepted: "selftest.verdict.accepted",
  "wrong-answer": "selftest.verdict.wrongAnswer",
  "compile-error": "selftest.verdict.compileError",
  "runtime-error": "selftest.verdict.runtimeError",
  "time-limit-exceeded": "selftest.verdict.timeLimitExceeded",
  finished: "selftest.verdict.finished",
  truncated: "selftest.verdict.truncated"
};

const FAILURE_MESSAGES: Readonly<Record<SiteSelfTestFailure, MessageKey>> = {
  auth: "selftest.error.auth",
  rejected: "selftest.error.rejected",
  timeout: "selftest.error.timeout",
  network: "selftest.error.network",
  busy: "selftest.error.busy",
  "no-source": "selftest.error.noSource",
  "no-contest": "selftest.error.noContest",
  "no-language": "selftest.error.noLanguage",
  "no-token": "selftest.error.noToken",
  "too-large": "selftest.error.tooLarge",
  unsupported: "selftest.error.unsupported"
};

function verdictKind(verdict: SelfTestVerdict): "success" | "info" | "error" {
  if (verdict === "accepted") return "success";
  if (verdict === "finished") return "info";
  return "error";
}

const TOOLBAR_ICONS = {
  run: "play_arrow",
  batch: "fast_forward",
  clear: "restart_alt",
  collapse: "expand_more",
  scrollBack: "expand_more",
  scrollForward: "expand_more"
};

function toolbarButton(
  action: keyof typeof TOOLBAR_ICONS,
  onClick: () => void
): IconButtonComponent {
  const button = createIconButton({
    icon: TOOLBAR_ICONS[action],
    ariaLabel: t(`selftest.${action}`),
    variant: action === "run" ? "filled" : "standard",
    size: "xs"
  }).on("click", onClick);
  if (action === "scrollBack" || action === "scrollForward") {
    button.addClass("ma-selftest-samples-edge");
    button.element.dataset.side = action === "scrollBack" ? "start" : "end";
  } else {
    button.element.dataset.selftestAction = action;
  }
  return button;
}

interface PanelNodes {
  readonly run: IconButtonComponent;
  readonly batch: IconButtonComponent;
  readonly clear: IconButtonComponent;
  readonly collapse: IconButtonComponent;
  readonly fab: FabComponent;
  readonly fabHost: HTMLDivElement;
  readonly samples: HTMLDivElement;
  readonly sampleTrack: HTMLDivElement;
  readonly sampleStart: IconButtonComponent;
  readonly sampleEnd: IconButtonComponent;
  readonly status: HTMLParagraphElement;
  readonly inputLabel: HTMLSpanElement;
  readonly expectedLabel: HTMLSpanElement;
  readonly outputLabel: HTMLSpanElement;
  readonly inputHost: HTMLDivElement;
  readonly expectedHost: HTMLDivElement;
  readonly outputHost: HTMLDivElement;
}

interface PanelEditors {
  readonly input: monaco.editor.IStandaloneCodeEditor;
  readonly expected: monaco.editor.IStandaloneCodeEditor;
  readonly output: monaco.editor.IStandaloneCodeEditor;
  readonly inputModel: monaco.editor.ITextModel;
  readonly expectedModel: monaco.editor.ITextModel;
  readonly outputModel: monaco.editor.ITextModel;
}

function editorOptions(
  fontFamily: string,
  tabSize: number,
  ariaLabel: string,
  readOnly = false
): monaco.editor.IStandaloneEditorConstructionOptions {
  return {
    automaticLayout: true,
    minimap: { enabled: false },
    lineNumbers: "on",
    lineNumbersMinChars: 2,
    glyphMargin: false,
    folding: false,
    scrollBeyondLastLine: false,
    wordWrap: "on",
    fontSize: 12,
    lineHeight: 16,
    padding: { top: 4, bottom: 4 },
    renderLineHighlight: "none",
    overviewRulerLanes: 0,
    tabSize,
    scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8 },
    fontFamily,
    ariaLabel,
    ...(readOnly ? { readOnly: true, domReadOnly: true } : {})
  };
}

class AtCoderSelfTestPanel implements SelfTestPanel {
  private readonly options: SelfTestPanelOptions;

  private nodes: PanelNodes | null = null;
  private editors: PanelEditors | null = null;
  private samples: readonly SiteSelfTestSample[] = [];
  private fontFamily: string;
  private tabSize: number;
  private tone: "light" | "dark" | null = null;
  private editorTheme: string | null = null;
  private active = false;
  private collapsed = false;
  private collapseFrame = 0;
  private expandedHeight = 196;
  private running = false;
  private runningId = 0;
  private sequence = 0;
  private batch: { index: number; readonly total: number } | null = null;
  private readonly sampleButtons: ButtonComponent[] = [];
  private readonly sampleVerdicts = new Map<number, SelfTestVerdict>();
  private decorations: {
    readonly expected: monaco.editor.IEditorDecorationsCollection;
    readonly output: monaco.editor.IEditorDecorationsCollection;
  } | null = null;
  private watchdog: number | null = null;
  private observer: ResizeObserver | null = null;
  private frameRequest = 0;
  private disposed = false;

  constructor(options: SelfTestPanelOptions) {
    this.options = options;
    this.fontFamily = options.getFontFamily();
    this.tabSize = options.getTabSize();
  }

  setSite(site: SiteId | null): void {
    if (this.disposed) return;
    this.active = site !== null && PANEL_SITES.includes(site);
    if (this.active && !this.nodes) {
      this.build();
    }
    this.cancelCollapseAnimation();
    this.options.root.style.removeProperty("flex-basis");
    this.options.root.style.removeProperty("block-size");
    this.options.root.hidden = !this.active;
    this.applyCollapsed();
    if (this.active) {
      this.editors?.input.layout();
      this.editors?.expected.layout();
      this.editors?.output.layout();
    }
    this.scheduleHeightReport();
  }

  setSamples(samples: readonly SiteSelfTestSample[]): void {
    if (this.disposed) return;
    // A repeated message for the same statement must not disturb a live batch;
    // a different statement invalidates both the batch and its verdict colours.
    if (
      this.samples.length === samples.length &&
      this.samples.every(
        (sample, index) =>
          sample.input === samples[index]?.input &&
          sample.output === samples[index]?.output
      )
    ) {
      return;
    }
    this.cancelBatch();
    this.destroySampleButtons();
    this.sampleVerdicts.clear();
    this.samples = samples;
    this.renderSamples();
  }

  showResult(outcome: SiteSelfTestOutcome): void {
    if (this.disposed || this.runningId === 0 || outcome.requestId !== this.runningId) {
      return;
    }
    this.clearWatchdog();
    this.runningId = 0;
    this.setRunning(false);
    const nodes = this.nodes;
    const editors = this.editors;
    if (!nodes || !editors) return;
    if (!outcome.ok || !outcome.result) {
      this.showFailure(outcome.failure ?? "network", outcome.detail);
      return;
    }
    this.showSuccess(outcome.result);
  }

  refreshLabels(): void {
    const nodes = this.nodes;
    if (!nodes) return;
    this.options.root.setAttribute("aria-label", t("selftest.ariaLabel"));
    nodes.inputLabel.textContent = t("selftest.input");
    nodes.expectedLabel.textContent = t("selftest.expected");
    nodes.outputLabel.textContent = t("selftest.output");
    this.labelAction(nodes.run, this.running ? "selftest.running" : "selftest.run");
    this.labelAction(nodes.clear, "selftest.clear");
    this.updateBatchLabel();
    this.labelAction(nodes.collapse, "selftest.collapse");
    this.labelAction(nodes.fab, "selftest.expand");
    this.labelAction(nodes.sampleStart, "selftest.scrollBack");
    this.labelAction(nodes.sampleEnd, "selftest.scrollForward");
    this.renderSamples();
    this.editors?.input.updateOptions({ ariaLabel: t("selftest.input") });
    this.editors?.expected.updateOptions({ ariaLabel: t("selftest.expected") });
    this.editors?.output.updateOptions({ ariaLabel: t("selftest.output") });
  }

  /** Icon buttons get their name from the label and a matching tooltip. */
  private labelAction(action: IconButtonComponent | FabComponent, key: MessageKey): void {
    const button = action.element;
    const label = t(key);
    button.setAttribute("aria-label", label);
    button.title = label;
  }

  setFontFamily(fontFamily: string): void {
    this.fontFamily = fontFamily;
    this.editors?.input.updateOptions({ fontFamily });
    this.editors?.expected.updateOptions({ fontFamily });
    this.editors?.output.updateOptions({ fontFamily });
  }

  setTabSize(tabSize: number): void {
    this.tabSize = tabSize;
    this.editors?.input.updateOptions({ tabSize });
    this.editors?.expected.updateOptions({ tabSize });
    this.editors?.output.updateOptions({ tabSize });
  }

  setTheme(tone: "light" | "dark", editorTheme: string): void {
    this.tone = tone;
    this.editorTheme = editorTheme;
    this.applyTheme();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearWatchdog();
    this.cancelCollapseAnimation();
    this.observer?.disconnect();
    this.observer = null;
    if (this.frameRequest !== 0) {
      cancelAnimationFrame(this.frameRequest);
      this.frameRequest = 0;
    }
    const editors = this.editors;
    if (editors) {
      editors.input.dispose();
      editors.expected.dispose();
      editors.output.dispose();
      editors.inputModel.dispose();
      editors.expectedModel.dispose();
      editors.outputModel.dispose();
    }
    this.editors = null;
    this.decorations = null;
    this.destroySampleButtons();
    stopFollowingSystem(this.options.root);
    const nodes = this.nodes;
    if (nodes) {
      nodes.run.destroy();
      nodes.batch.destroy();
      nodes.clear.destroy();
      nodes.collapse.destroy();
      nodes.sampleStart.destroy();
      nodes.sampleEnd.destroy();
      nodes.fab.destroy();
      stopFollowingSystem(nodes.fabHost);
      nodes.fabHost.remove();
    }
    this.nodes = null;
    this.options.root.replaceChildren();
    this.options.root.hidden = true;
  }

  private applyTheme(): void {
    applyUiTheme(this.options.root, this.tone, this.editorTheme);
    applyUiTheme(this.nodes?.fabHost ?? null, this.tone, this.editorTheme);
  }

  private setCollapsed(collapsed: boolean): void {
    if (this.disposed || this.collapsed === collapsed) return;
    // Start from whatever is on screen right now: toggling mid-transition must
    // continue from the live height instead of jumping to an endpoint.
    const fromPx = this.liveHeight();
    this.collapsed = collapsed;
    if (!collapsed && this.nodes) {
      // The floating button must not sit over the panel while it grows back.
      this.options.root.inert = false;
      if (document.activeElement === this.nodes.fab.element) {
        this.nodes.collapse.element.focus({ preventScroll: true });
      }
      this.nodes.fabHost.hidden = true;
    }
    this.animateCollapse(fromPx, collapsed ? 0 : this.expandedHeight);
  }

  private liveHeight(): number {
    const root = this.options.root;
    if (root.hidden) return 0;
    return Math.max(0, Math.round(root.getBoundingClientRect().height));
  }

  /**
   * Animate the panel height while reporting every step, so the page spacer
   * and the iframe resize in the same rhythm instead of snapping.
   */
  private animateCollapse(fromPx: number, toPx: number): void {
    const root = this.options.root;
    this.cancelCollapseAnimation();
    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;
    if (reducedMotion || fromPx === toPx) {
      this.finishCollapse(toPx);
      return;
    }
    const started = performance.now();
    const step = (now: number): void => {
      const progress = Math.min(1, (now - started) / COLLAPSE_DURATION_MS);
      const eased = 1 - (1 - progress) ** 3;
      const height = Math.round(fromPx + (toPx - fromPx) * eased);
      root.style.setProperty("flex-basis", `${height}px`);
      root.style.setProperty("block-size", `${height}px`);
      this.postHeight(height);
      if (progress < 1) {
        this.collapseFrame = requestAnimationFrame(step);
        return;
      }
      this.collapseFrame = 0;
      this.finishCollapse(toPx);
    };
    this.collapseFrame = requestAnimationFrame(step);
  }

  private finishCollapse(heightPx: number): void {
    const root = this.options.root;
    root.style.removeProperty("flex-basis");
    root.style.removeProperty("block-size");
    this.applyCollapsed();
    this.postHeight(heightPx);
    if (!this.collapsed) {
      this.editors?.input.layout();
      this.editors?.expected.layout();
      this.editors?.output.layout();
    }
  }

  private cancelCollapseAnimation(): void {
    if (this.collapseFrame === 0) return;
    cancelAnimationFrame(this.collapseFrame);
    this.collapseFrame = 0;
  }

  private postHeight(heightPx: number): void {
    this.options.post({
      __ma: 1,
      type: "ma/selftest-resize",
      height: Math.max(0, Math.round(heightPx))
    });
  }

  /**
   * Collapsing hands the panel's height back to the page; the floating button
   * is then the only way back in, and only on the panel's own site.
   */
  private applyCollapsed(): void {
    const collapsed = this.collapsed && this.active;
    this.options.root.dataset.collapsed = collapsed ? "true" : "false";
    if (this.nodes) {
      this.nodes.fabHost.hidden = !collapsed;
      if (collapsed && this.options.root.contains(document.activeElement)) {
        this.nodes.fab.element.focus({ preventScroll: true });
      }
    }
    this.options.root.inert = collapsed;
  }

  private build(): void {
    const run = toolbarButton("run", () => this.run());
    const clear = toolbarButton("clear", () => this.clear());
    const batch = toolbarButton("batch", () => this.startBatch());
    const sampleTrack = el("div", {
      class: "ma-selftest-samples-track",
      onscroll: () => this.updateSampleOverflow()
    });
    const sampleStart = toolbarButton("scrollBack", () => this.scrollSamples(-1));
    const sampleEnd = toolbarButton("scrollForward", () => this.scrollSamples(1));
    const samples = el("div", { class: "ma-selftest-samples" }, [
      sampleTrack,
      sampleStart.element,
      sampleEnd.element
    ]);
    const status = el("p", {
      id: "ma-selftest-status",
      class: "ma-selftest-status mtrl-label-medium",
      role: "status",
      "aria-live": "polite",
      "aria-atomic": "true"
    });
    const collapse = toolbarButton("collapse", () => this.setCollapsed(true));
    collapse.element.setAttribute("aria-controls", this.options.root.id);

    const toolbar = el("div", { class: "ma-selftest-toolbar" }, [
      run.element,
      batch.element,
      clear.element,
      samples,
      status,
      collapse.element
    ]);
    const grid = el("div", { class: "ma-selftest-grid" });
    const input = this.buildCell(grid, "input", t("selftest.input"));
    const expected = this.buildCell(grid, "expected", t("selftest.expected"));
    const output = this.buildCell(grid, "output", t("selftest.output"));
    // The collapsed panel is inert, so its reopen button has a separate root.
    const fab = createFab({
      variant: "secondary-container",
      size: "small",
      icon: "science",
      ariaLabel: t("selftest.expand")
    }).on("click", () => this.setCollapsed(false));
    fab.element.dataset.selftestAction = "expand";
    fab.element.setAttribute("aria-controls", this.options.root.id);
    for (const action of [run, batch, clear, collapse, sampleStart, sampleEnd, fab]) {
      const icon = action.icon.getElement();
      icon?.classList.add("ma-icon");
      icon?.setAttribute("aria-hidden", "true");
    }
    const fabHost = el("div", { class: "ma-ui ma-selftest-fab", hidden: true }, [
      fab.element
    ]);
    this.options.root.replaceChildren(toolbar, grid);
    document.body.append(fabHost);

    const nodes: PanelNodes = {
      run,
      batch,
      clear,
      collapse,
      fab,
      fabHost,
      samples,
      sampleTrack,
      sampleStart,
      sampleEnd,
      status,
      inputLabel: input.label,
      expectedLabel: expected.label,
      outputLabel: output.label,
      inputHost: input.host,
      expectedHost: expected.host,
      outputHost: output.host
    };
    this.nodes = nodes;

    const inputModel = monaco.editor.createModel(
      "",
      "plaintext",
      monaco.Uri.parse(`${SELFTEST_MODEL_ROOT}input`)
    );
    const expectedModel = monaco.editor.createModel(
      "",
      "plaintext",
      monaco.Uri.parse(`${SELFTEST_MODEL_ROOT}expected`)
    );
    const outputModel = monaco.editor.createModel(
      "",
      "plaintext",
      monaco.Uri.parse(`${SELFTEST_MODEL_ROOT}output`)
    );
    const tabSize = this.tabSize;
    const editors: PanelEditors = {
      input: monaco.editor.create(nodes.inputHost, {
        ...editorOptions(this.fontFamily, tabSize, t("selftest.input")),
        model: inputModel
      }),
      expected: monaco.editor.create(nodes.expectedHost, {
        ...editorOptions(this.fontFamily, tabSize, t("selftest.expected")),
        model: expectedModel
      }),
      output: monaco.editor.create(nodes.outputHost, {
        ...editorOptions(this.fontFamily, tabSize, t("selftest.output"), true),
        model: outputModel
      }),
      inputModel,
      expectedModel,
      outputModel
    };
    this.editors = editors;

    this.decorations = {
      expected: editors.expected.createDecorationsCollection(),
      output: editors.output.createDecorationsCollection()
    };
    this.applyTheme();
    this.refreshLabels();

    this.observer = new ResizeObserver(() => {
      this.updateSampleOverflow();
      this.scheduleHeightReport();
    });
    this.observer.observe(this.options.root);
    this.observer.observe(sampleTrack);
  }

  /** Build one labelled cell and return its label and editor host. */
  private buildCell(
    grid: HTMLElement,
    name: "input" | "expected" | "output",
    label: string
  ): { readonly label: HTMLSpanElement; readonly host: HTMLDivElement } {
    const labelNode = el("span", { class: "ma-selftest-label mtrl-label-medium" }, [label]);
    const host = el("div", {
      id: `ma-selftest-${name}`,
      class: "ma-selftest-editor"
    });
    grid.append(el("div", { class: "ma-selftest-cell" }, [labelNode, host]));
    return { label: labelNode, host };
  }

  private destroySampleButtons(): void {
    for (const button of this.sampleButtons) button.destroy();
    this.sampleButtons.length = 0;
  }

  private renderSamples(): void {
    const nodes = this.nodes;
    if (!nodes) return;
    // Retain the buttons, focus and scroll position throughout a batch.
    this.samples.forEach((sample, position) => {
      const index = position + 1;
      const fill = t("selftest.fillSample", { index });
      const verdict = this.sampleVerdicts.get(index);
      const active = this.batch !== null && this.batch.index + 1 === index;
      let button = this.sampleButtons[position];
      if (!button) {
        button = createButton({
          variant: "text",
          size: "xs",
          text: `#${index}`,
          disabled: this.running
        }).on("click", () => this.fillSample(sample));
        button.element.dataset.sampleIndex = String(index);
        this.sampleButtons.push(button);
        nodes.sampleTrack.append(button.element);
      }
      button.setAriaLabel(fill);
      const element = button.element;
      element.title = fill;
      if (verdict) {
        element.dataset.verdict = verdict;
        element.setAttribute("aria-description", t(VERDICT_LABELS[verdict]));
      } else {
        delete element.dataset.verdict;
        element.removeAttribute("aria-description");
      }
      if (active) element.dataset.active = "true";
      else delete element.dataset.active;
    });
    if (this.running || !this.samples.length) nodes.batch.disable();
    else nodes.batch.enable();
    this.updateSampleOverflow();
  }

  /**
   * Overflow is shown as a gradient plus arrow on the side that still has
   * hidden chips; the track itself never draws a scrollbar.
   */
  private updateSampleOverflow(): void {
    const nodes = this.nodes;
    if (!nodes) return;
    const track = nodes.sampleTrack;
    const hidden = track.scrollWidth - track.clientWidth;
    if (hidden <= 1) {
      delete nodes.samples.dataset.overflow;
      return;
    }
    const atStart = track.scrollLeft <= 1;
    const atEnd = track.scrollLeft >= hidden - 1;
    nodes.samples.dataset.overflow = atStart ? "end" : atEnd ? "start" : "both";
  }

  private scrollSamples(direction: -1 | 1): void {
    const track = this.nodes?.sampleTrack;
    if (!track) return;
    // Instant rather than smooth: a scroll animation can stall in a throttled
    // frame, leaving the arrow state out of step with the visible chips.
    track.scrollBy({
      left: direction * Math.max(120, Math.round(track.clientWidth * 0.8)),
      behavior: "auto"
    });
    // scrollBy is synchronous here, so the edges can be settled immediately
    // instead of waiting for a scroll event the browser may defer.
    this.updateSampleOverflow();
  }

  /** Test every sample in order, stopping at the first non-AC verdict. */
  private startBatch(): void {
    if (this.disposed || !this.active || this.running || this.runningId !== 0) {
      return;
    }
    if (this.samples.length === 0) return;
    this.sampleVerdicts.clear();
    this.batch = { index: 0, total: this.samples.length };
    this.runBatchStep();
  }

  private runBatchStep(): void {
    const batch = this.batch;
    const editors = this.editors;
    if (!batch || !editors) return;
    const sample = this.samples[batch.index];
    if (!sample) {
      this.finishBatch();
      return;
    }
    editors.inputModel.setValue(sample.input);
    editors.expectedModel.setValue(sample.output);
    editors.outputModel.setValue("");
    this.clearStatus();
    this.updateBatchLabel();
    this.renderSamples();
    this.startRun();
  }

  private recordSampleVerdict(verdict: SelfTestVerdict): void {
    const batch = this.batch;
    if (!batch) return;
    if (this.samples[batch.index] === undefined) {
      this.finishBatch();
      return;
    }
    this.sampleVerdicts.set(batch.index + 1, verdict);
    this.renderSamples();
    if (verdict !== "accepted") {
      // The first anomaly stays on screen: its input, expected and output.
      this.finishBatch();
      return;
    }
    batch.index += 1;
    if (batch.index >= batch.total) {
      this.finishBatch();
      return;
    }
    // Let the chip paint before the next request starts.
    window.setTimeout(() => {
      if (this.batch === batch) {
        this.runBatchStep();
      }
    }, 0);
  }

  private finishBatch(): void {
    this.batch = null;
    this.updateBatchLabel();
    this.renderSamples();
  }

  private cancelBatch(): void {
    if (!this.batch) return;
    this.finishBatch();
  }

  private updateBatchLabel(): void {
    const nodes = this.nodes;
    if (!nodes) return;
    const batch = this.batch;
    const label = batch
      ? t("selftest.batchRunning", {
          index: Math.min(batch.index + 1, batch.total),
          total: batch.total
        })
      : t("selftest.batch");
    nodes.batch.setAriaLabel(label);
    nodes.batch.element.title = label;
  }

  private fillSample(sample: SiteSelfTestSample): void {
    const editors = this.editors;
    if (!editors || this.running) return;
    this.cancelBatch();
    editors.inputModel.setValue(sample.input);
    editors.expectedModel.setValue(sample.output);
    editors.outputModel.setValue("");
    this.clearStatus();
  }

  private clear(): void {
    const editors = this.editors;
    if (!editors || this.running) return;
    this.cancelBatch();
    editors.inputModel.setValue("");
    editors.expectedModel.setValue("");
    editors.outputModel.setValue("");
    this.clearStatus();
  }

  private clearStatus(): void {
    const nodes = this.nodes;
    if (!nodes) return;
    nodes.status.textContent = "";
    delete nodes.status.dataset.verdict;
    delete nodes.status.dataset.kind;
    this.clearMismatches();
  }

  private run(): void {
    this.cancelBatch();
    this.startRun();
  }

  /** Post one custom-test request for whatever the editors currently hold. */
  private startRun(): void {
    const editors = this.editors;
    const nodes = this.nodes;
    if (!editors || !nodes || this.running || this.runningId !== 0) return;
    const source = this.options.getSource();
    const input = editors.inputModel.getValue();
    if (
      TEXT_ENCODER.encode(source).byteLength > ATCODER_CUSTOM_TEST_TEXT_LIMIT ||
      TEXT_ENCODER.encode(input).byteLength > ATCODER_CUSTOM_TEST_TEXT_LIMIT
    ) {
      this.showFailure("too-large");
      return;
    }

    this.sequence += 1;
    const requestId = this.sequence;
    this.runningId = requestId;
    this.setRunning(true);
    // The previous run's stdout must not sit next to a pending verdict.
    editors.outputModel.setValue("");
    this.clearStatus();
    this.options.post({
      __ma: 1,
      type: "ma/selftest-run",
      requestId,
      source,
      input
    });
    this.watchdog = window.setTimeout(() => {
      this.watchdog = null;
      if (this.runningId !== requestId) return;
      this.runningId = 0;
      this.setRunning(false);
      this.showFailure("timeout");
    }, WATCHDOG_MS);
  }

  private setRunning(running: boolean): void {
    this.running = running;
    const nodes = this.nodes;
    if (!nodes) return;
    const toggle = running ? "disable" : "enable";
    nodes.run[toggle]();
    this.labelAction(nodes.run, running ? "selftest.running" : "selftest.run");
    nodes.clear[toggle]();
    if (this.samples.length) nodes.batch[toggle]();
    nodes.sampleStart[toggle]();
    nodes.sampleEnd[toggle]();
    for (const button of this.sampleButtons) button[toggle]();
  }

  private showSuccess(result: SiteSelfTestResult): void {
    const nodes = this.nodes;
    const editors = this.editors;
    if (!nodes || !editors) return;
    const expected = editors.expectedModel.getValue();
    const verdict = judgeSelfTest(expected, result);
    editors.outputModel.setValue(this.outputText(result, verdict));
    const stats = [result.time, result.memory].filter(
      (value) => value.length > 0 && !value.startsWith("-")
    );
    nodes.status.textContent = [t(VERDICT_LABELS[verdict]), ...stats].join(" · ");
    nodes.status.dataset.verdict = verdict;
    nodes.status.dataset.kind = verdictKind(verdict);
    this.recordSampleVerdict(verdict);
    this.markMismatches(verdict === "wrong-answer" ? expected : "", result.stdout);
  }

  /**
   * Highlight the lines that differ, the way a diff would: an inserted line
   * does not smear everything after it. Cleared for every other verdict.
   */
  private markMismatches(expected: string, actual: string): void {
    const editors = this.editors;
    const collections = this.decorations;
    if (!editors || !collections) return;
    const diff = diffOutputLines(expected, actual);
    const decorations = (lines: readonly number[]) =>
      lines.map((line) => ({
        range: new monaco.Range(line, 1, line, 1),
        options: { isWholeLine: true, className: "ma-selftest-line-mismatch" }
      }));
    collections.expected.set(decorations(diff.expected));
    collections.output.set(decorations(diff.actual));
    const firstExpected = diff.expected[0];
    if (firstExpected !== undefined) {
      editors.expected.revealLineInCenterIfOutsideViewport(firstExpected);
    }
    const firstActual = diff.actual[0];
    if (firstActual !== undefined) {
      editors.output.revealLineInCenterIfOutsideViewport(firstActual);
    }
  }

  private clearMismatches(): void {
    this.decorations?.expected.clear();
    this.decorations?.output.clear();
  }

  /**
   * Everything a run has to say goes into the program-output pane: the program
   * output itself, a compiler log when there is no output, runtime diagnostics,
   * and the truncation note. One pane, one place to look.
   */
  private outputText(
    result: SiteSelfTestResult,
    verdict: SelfTestVerdict
  ): string {
    if (verdict === "compile-error") {
      return result.stderr.length > 0
        ? result.stderr
        : t("selftest.verdict.compileError");
    }
    const lines: string[] = [];
    if (result.stdout.length > 0) {
      lines.push(result.stdout.replace(/\n+$/u, ""));
    }
    if (result.stderr.length > 0) {
      lines.push(result.stderr.replace(/\n+$/u, ""));
    }
    if (result.truncated) {
      lines.push(t("selftest.verdict.truncated"));
    }
    return lines.join("\n");
  }

  private showFailure(failure: SiteSelfTestFailure, detail?: string): void {
    const nodes = this.nodes;
    const editors = this.editors;
    if (!nodes || !editors) return;
    this.cancelBatch();
    this.clearMismatches();
    nodes.status.textContent = t("selftest.status.failed");
    nodes.status.dataset.verdict = "failed";
    nodes.status.dataset.kind = "error";
    const template = FAILURE_MESSAGES[failure];
    editors.outputModel.setValue(t(template, { detail: detail ?? "" }));
  }

  private clearWatchdog(): void {
    if (this.watchdog !== null) {
      window.clearTimeout(this.watchdog);
      this.watchdog = null;
    }
  }

  private scheduleHeightReport(): void {
    if (this.disposed || this.frameRequest !== 0) return;
    this.frameRequest = requestAnimationFrame(() => {
      this.frameRequest = 0;
      const root = this.options.root;
      const height = root.hidden
        ? 0
        : Math.round(root.getBoundingClientRect().height);
      // Remember the resting expanded height for the next opening animation,
      // but never sample it mid-transition.
      if (
        this.collapseFrame === 0 &&
        !root.hidden &&
        root.dataset.collapsed !== "true" &&
        height > 0
      ) {
        this.expandedHeight = height;
      }
      this.options.post({ __ma: 1, type: "ma/selftest-resize", height });
    });
  }
}

export function createSelfTestPanel(
  options: SelfTestPanelOptions
): SelfTestPanel {
  return new AtCoderSelfTestPanel(options);
}
