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
  setTheme(theme: "light" | "dark" | null): void;
  dispose(): void;
}

export interface SelfTestPanelOptions {
  readonly root: HTMLElement;
  readonly post: (message: EditorToContent) => void;
  readonly getSource: () => string;
  readonly getFontFamily: () => string;
  readonly getTabSize: () => number;
}

const PANEL_SITE: SiteId = "atcoder";
const SELFTEST_MODEL_ROOT = "inmemory://monacoanywhere/selftest/";
const WATCHDOG_MS = 75_000;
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
  "no-contest": "selftest.error.noContest",
  "no-language": "selftest.error.noLanguage",
  "no-token": "selftest.error.noToken",
  "too-large": "selftest.error.tooLarge"
};

function verdictKind(verdict: SelfTestVerdict): "success" | "info" | "error" {
  if (verdict === "accepted") return "success";
  if (verdict === "finished") return "info";
  return "error";
}

interface PanelNodes {
  readonly run: HTMLButtonElement;
  readonly clear: HTMLButtonElement;
  readonly collapse: HTMLButtonElement;
  readonly fab: HTMLButtonElement;
  readonly fabHost: HTMLDivElement;
  readonly samples: HTMLDivElement;
  readonly sampleTrack: HTMLDivElement;
  readonly sampleStart: HTMLButtonElement;
  readonly sampleEnd: HTMLButtonElement;
  readonly status: HTMLParagraphElement;
  readonly error: HTMLPreElement;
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
  private theme: "light" | "dark" | null = null;
  private active = false;
  private collapsed = false;
  private running = false;
  private runningId = 0;
  private sequence = 0;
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
    this.active = site === PANEL_SITE;
    if (this.active && !this.nodes) {
      this.build();
    }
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
  private labelAction(button: HTMLButtonElement, key: MessageKey): void {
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

  setTheme(theme: "light" | "dark" | null): void {
    this.theme = theme;
    this.applyTheme();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clearWatchdog();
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
    this.nodes?.fabHost.remove();
    this.nodes = null;
    this.options.root.replaceChildren();
    this.options.root.hidden = true;
  }

  private applyTheme(): void {
    const themed: HTMLElement[] = [this.options.root];
    if (this.nodes) {
      themed.push(this.nodes.fabHost);
    }
    for (const element of themed) {
      if (this.theme === null) {
        delete element.dataset.theme;
      } else {
        element.dataset.theme = this.theme;
      }
    }
  }

  private setCollapsed(collapsed: boolean): void {
    if (this.disposed || this.collapsed === collapsed) return;
    this.collapsed = collapsed;
    this.applyCollapsed();
    if (!collapsed) {
      this.editors?.input.layout();
      this.editors?.expected.layout();
      this.editors?.output.layout();
    }
    this.scheduleHeightReport();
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
    }
  }

  private build(): void {
    const icon = (name: string): HTMLSpanElement =>
      el("span", { class: "m3e-icon", "aria-hidden": "true" }, [name]);
    const run = el("button", {
      type: "button",
      class:
        "m3e-icon-button m3e-icon-button--filled m3e-icon-button--size-xs",
      "data-selftest-action": "run",
      onclick: () => this.run()
    }, [icon("play_arrow")]);
    const clear = el("button", {
      type: "button",
      class: "m3e-icon-button m3e-icon-button--size-xs",
      "data-selftest-action": "clear",
      onclick: () => this.clear()
    }, [icon("restart_alt")]);
    const sampleTrack = el("div", {
      class: "ma-selftest-samples-track",
      onscroll: () => this.updateSampleOverflow()
    });
    const sampleStart = el("button", {
      type: "button",
      class: "ma-selftest-samples-edge",
      "data-side": "start",
      onclick: () => this.scrollSamples(-1)
    }, [icon("expand_more")]);
    const sampleEnd = el("button", {
      type: "button",
      class: "ma-selftest-samples-edge",
      "data-side": "end",
      onclick: () => this.scrollSamples(1)
    }, [icon("expand_more")]);
    const samples = el("div", { class: "ma-selftest-samples" }, [
      sampleTrack,
      sampleStart,
      sampleEnd
    ]);
    const status = el("p", {
      id: "ma-selftest-status",
      class: "ma-selftest-status",
      role: "status",
      "aria-live": "polite",
      "aria-atomic": "true"
    });
    const collapse = el("button", {
      type: "button",
      class: "m3e-icon-button m3e-icon-button--size-xs",
      "data-selftest-action": "collapse",
      onclick: () => this.setCollapsed(true)
    }, [icon("expand_more")]);

    const toolbar = el("div", { class: "ma-selftest-toolbar" }, [
      run,
      clear,
      samples,
      status,
      collapse
    ]);
    const grid = el("div", { class: "ma-selftest-grid" });
    const input = this.buildCell(grid, "input", t("selftest.input"));
    const expected = this.buildCell(grid, "expected", t("selftest.expected"));
    const output = this.buildCell(grid, "output", t("selftest.output"));
    const error = el("pre", {
      id: "ma-selftest-error",
      class: "ma-selftest-error",
      "aria-live": "polite"
    });
    // The collapsed panel occupies no space, so reopening needs a control that
    // lives outside it: a FAB over the code editor. M3E classes and the icon
    // font only resolve inside a `.ma-ui` root, so the button gets its own.
    const fab = el("button", {
      type: "button",
      class: "m3e-fab m3e-fab--secondary-container m3e-fab--size-small",
      "data-selftest-action": "expand",
      onclick: () => this.setCollapsed(false)
    }, [icon("science")]);
    const fabHost = el("div", { class: "ma-ui ma-selftest-fab", hidden: true }, [
      fab
    ]);
    this.options.root.replaceChildren(toolbar, grid, error);
    document.body.append(fabHost);

    const nodes: PanelNodes = {
      run,
      clear,
      collapse,
      fab,
      fabHost,
      samples,
      sampleTrack,
      sampleStart,
      sampleEnd,
      status,
      error,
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
    const labelNode = el("span", { class: "ma-selftest-label" }, [label]);
    const host = el("div", {
      id: `ma-selftest-${name}`,
      class: "ma-selftest-editor"
    });
    grid.append(el("div", { class: "ma-selftest-cell" }, [labelNode, host]));
    return { label: labelNode, host };
  }

  private renderSamples(): void {
    const nodes = this.nodes;
    if (!nodes) return;
    const buttons = this.samples.map((sample, position) => {
      const index = position + 1;
      const fill = t("selftest.fillSample", { index });
      return el("button", {
        type: "button",
        class: "m3e-button m3e-button--text m3e-button--size-xs",
        "data-sample-index": String(index),
        "aria-label": fill,
        title: fill,
        disabled: this.running,
        onclick: () => this.fillSample(sample)
      }, [`#${index}`]);
    });
    nodes.sampleTrack.replaceChildren(...buttons);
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

  private fillSample(sample: SiteSelfTestSample): void {
    const editors = this.editors;
    if (!editors || this.running) return;
    editors.inputModel.setValue(sample.input);
    editors.expectedModel.setValue(sample.output);
    editors.outputModel.setValue("");
    this.clearStatus();
  }

  private clear(): void {
    const editors = this.editors;
    if (!editors || this.running) return;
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
    nodes.error.textContent = "";
    this.clearMismatches();
  }

  private run(): void {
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
    nodes.run.disabled = running;
    this.labelAction(nodes.run, running ? "selftest.running" : "selftest.run");
    nodes.clear.disabled = running;
    for (const button of nodes.samples.querySelectorAll("button")) {
      button.disabled = running;
    }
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
    nodes.error.textContent = this.errorLines(result, verdict).join("\n");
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
   * A compile error has no program output, so the compiler log takes that pane:
   * it is multi-line and scrollable, which is where a log belongs.
   */
  private outputText(
    result: SiteSelfTestResult,
    verdict: SelfTestVerdict
  ): string {
    if (verdict !== "compile-error") {
      return result.stdout;
    }
    return result.stderr.length > 0
      ? result.stderr
      : t("selftest.verdict.compileError");
  }

  /**
   * The strip is the fallback channel: runtime diagnostics, the truncation
   * note, and request failures. It stays hidden while it has nothing to say.
   */
  private errorLines(
    result: SiteSelfTestResult,
    verdict: SelfTestVerdict
  ): string[] {
    const lines: string[] = [];
    if (verdict !== "compile-error" && result.stderr.length > 0) {
      lines.push(result.stderr);
    }
    if (result.truncated) {
      lines.push(t("selftest.verdict.truncated"));
    }
    return lines;
  }

  private showFailure(failure: SiteSelfTestFailure, detail?: string): void {
    const nodes = this.nodes;
    if (!nodes) return;
    this.clearMismatches();
    nodes.status.textContent = t("selftest.status.failed");
    nodes.status.dataset.verdict = "failed";
    nodes.status.dataset.kind = "error";
    const template = FAILURE_MESSAGES[failure];
    nodes.error.textContent = t(template, { detail: detail ?? "" });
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
      const collapsed = this.options.root.hidden || this.collapsed;
      const height = collapsed
        ? 0
        : Math.round(this.options.root.getBoundingClientRect().height);
      this.options.post({ __ma: 1, type: "ma/selftest-resize", height });
    });
  }
}

export function createSelfTestPanel(
  options: SelfTestPanelOptions
): SelfTestPanel {
  return new AtCoderSelfTestPanel(options);
}
