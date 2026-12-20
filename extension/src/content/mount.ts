/*
 * Replacement-editor overlay.
 *
 * The site adapter owns the original editor and supplies a unique selector for
 * the box the extension should cover. This module only mounts an extension
 * iframe over that box, hides the original element's paint while preserving its
 * layout, and follows geometry changes. It never reads or writes the site
 * editor; the adapter does that through the MAIN-world bridge.
 *
 * Teardown is synchronous and idempotent: pagehide, SPA navigation, and an
 * explicit "restore site editor" all go through the same path.
 */

import type {
  ContentToEditor,
  EditorSlotInfo
} from "../shared/site-protocol.js";
import { SITE_MESSAGE_LIMIT } from "../shared/site-protocol.js";

const OVERLAY_ATTRIBUTE = "data-monaco-anywhere-overlay";
const OVERLAY_ID = "monacoanywhere-editor-overlay";
const SPACER_ATTRIBUTE = "data-monaco-anywhere-selftest-spacer";
const RESIZE_ATTRIBUTE = "data-monaco-anywhere-resize";
const INITIAL_RESIZE_HEIGHT = 425;
const MIN_RESIZE_HEIGHT = 240;
const MAX_EXTRA_HEIGHT = 1_024;
const MAX_SELECTOR_LENGTH = 1024;

export interface OverlayMount {
  readonly iframe: HTMLIFrameElement;
  readonly target: HTMLElement;
  readonly slot: EditorSlotInfo;
  /** Post a validated editor message to the extension iframe. */
  post(message: ContentToEditor): boolean;
  /** Temporarily cover the page so editor dialogs center on the page. */
  setModal(active: boolean): void;
  /**
   * Reserve page space directly below the covered element, so content the
   * overlay grows into pushes the page down instead of hiding it.
   */
  setExtraHeight(height: number): void;
  destroy(): void;
}

interface SavedStyle {
  readonly value: string;
  readonly priority: string;
}

function saveStyle(element: Element, property: string): SavedStyle {
  const style = (element as HTMLElement).style;
  return {
    value: style.getPropertyValue(property),
    priority: style.getPropertyPriority(property)
  };
}

function restoreStyle(element: Element, property: string, saved: SavedStyle): void {
  const style = (element as HTMLElement).style;
  if (saved.value.length === 0) {
    style.removeProperty(property);
  } else {
    style.setProperty(property, saved.value, saved.priority);
  }
}

function extensionOriginOf(url: string): string {
  const parsed = new URL(url);
  if (parsed.protocol === "chrome-extension:") {
    return `${parsed.protocol}//${parsed.host}`;
  }
  return parsed.origin;
}

/**
 * Resolve the adapter selector to exactly one element. Ambiguous selectors are
 * rejected rather than guessed: covering the wrong page element would hide
 * content the user did not consent to replace.
 */
function resolveTarget(selector: string): HTMLElement | null {
  if (
    selector.length === 0 ||
    selector.length > MAX_SELECTOR_LENGTH ||
    !selector.trim()
  ) {
    return null;
  }
  let matches: NodeListOf<Element>;
  try {
    matches = document.querySelectorAll(selector);
  } catch {
    return null;
  }
  if (matches.length !== 1) {
    return null;
  }
  const target = matches[0];
  return target instanceof HTMLElement ? target : null;
}

/**
 * Find a parent that can host an absolutely positioned overlay. Elements with
 * `display: contents` generate no box, so their children are used instead.
 */
function findOverlayParent(target: HTMLElement): HTMLElement | null {
  let parent = target.parentElement;
  while (parent && parent !== document.documentElement) {
    if (getComputedStyle(parent).display !== "contents") {
      return parent;
    }
    parent = parent.parentElement;
  }
  return document.body ?? null;
}

class ConnectedOverlay implements OverlayMount {
  readonly iframe: HTMLIFrameElement;
  readonly target: HTMLElement;
  readonly slot: EditorSlotInfo;

  private readonly wrapper: HTMLDivElement;
  private readonly parent: HTMLElement;
  private readonly origin: string;
  private readonly savedTargetVisibility: SavedStyle;
  private readonly savedParentPosition: SavedStyle;
  private readonly changedParentPosition: boolean;
  private readonly resizeObserver: ResizeObserver;
  private frameRequest = 0;
  private destroyed = false;
  private modal = false;
  /* Fixed/sticky site chrome hidden while a dialog owns the viewport. */
  private modalHiddenChrome: Array<{
    readonly element: HTMLElement;
    readonly visibility: SavedStyle;
  }> = [];
  /* Ancestors whose clipping would cut the viewport-sized overlay. */
  private modalUnclipped: Array<{
    readonly element: HTMLElement;
    readonly overflowX: SavedStyle;
    readonly overflowY: SavedStyle;
    readonly contain: SavedStyle;
    readonly clipPath: SavedStyle;
  }> = [];
  private extraHeight = 0;
  private spacer: HTMLDivElement | null = null;
  private readonly savedTargetSizing: Array<{
    readonly property: string;
    readonly style: SavedStyle;
  }> = [];
  private resizeGrip: HTMLDivElement | null = null;
  private resizeHeight = 0;
  private resizeDrag: {
    readonly pointerId: number;
    readonly startY: number;
    readonly startHeight: number;
  } | null = null;

  constructor(
    slot: EditorSlotInfo,
    target: HTMLElement,
    parent: HTMLElement,
    src: string,
    title: string,
    resizeLabel?: string
  ) {
    this.slot = slot;
    this.target = target;
    this.parent = parent;
    this.origin = extensionOriginOf(src);
    this.savedTargetVisibility = saveStyle(target, "visibility");
    this.savedParentPosition = saveStyle(parent, "position");

    const parentPosition = getComputedStyle(parent).position;
    this.changedParentPosition = parentPosition === "static";
    if (this.changedParentPosition) {
      parent.style.setProperty("position", "relative", "important");
    }

    const wrapper = document.createElement("div");
    wrapper.setAttribute(OVERLAY_ATTRIBUTE, "");
    wrapper.style.setProperty("position", "absolute", "important");
    wrapper.style.setProperty("margin", "0", "important");
    wrapper.style.setProperty("padding", "0", "important");
    wrapper.style.setProperty("border", "0", "important");
    wrapper.style.setProperty("box-sizing", "border-box", "important");
    wrapper.style.setProperty("overflow", "hidden", "important");
    wrapper.style.setProperty("z-index", "2", "important");
    wrapper.style.setProperty("background", "#1e1e1e", "important");
    wrapper.style.setProperty("visibility", "hidden", "important");

    const iframe = document.createElement("iframe");
    iframe.id = OVERLAY_ID;
    iframe.title = title;
    iframe.src = src;
    iframe.referrerPolicy = "no-referrer";
    iframe.setAttribute("allow", "clipboard-read; clipboard-write; fullscreen");
    iframe.style.setProperty("display", "block", "important");
    iframe.style.setProperty("width", "100%", "important");
    iframe.style.setProperty("height", "100%", "important");
    iframe.style.setProperty("margin", "0", "important");
    iframe.style.setProperty("padding", "0", "important");
    iframe.style.setProperty("border", "0", "important");
    iframe.style.setProperty("background", "#1e1e1e", "important");
    wrapper.append(iframe);

    parent.append(wrapper);
    target.style.setProperty("visibility", "hidden", "important");

    this.wrapper = wrapper;
    this.iframe = iframe;

    this.resizeObserver = new ResizeObserver(() => this.schedule());
    this.resizeObserver.observe(target);
    this.resizeObserver.observe(parent);
    window.addEventListener("resize", this.schedule, { passive: true });
    window.addEventListener("scroll", this.schedule, {
      capture: true,
      passive: true
    });
    if (resizeLabel !== undefined) {
      this.enableResize(resizeLabel);
    }
    this.schedule();
  }

  private readonly schedule = (): void => {
    if (this.destroyed || this.frameRequest !== 0) return;
    this.frameRequest = requestAnimationFrame(() => {
      this.frameRequest = 0;
      this.updateGeometry();
    });
  };
  /**
   * The hidden native editor remains the page's height owner. Only its base
   * height changes; the self-test spacer and the grip stay separate siblings.
   */
  private enableResize(label: string): void {
    const initialHeight = Math.max(
      INITIAL_RESIZE_HEIGHT,
      Math.ceil(this.target.getBoundingClientRect().height)
    );
    for (const property of ["height", "min-height", "max-height", "resize"]) {
      this.savedTargetSizing.push({
        property,
        style: saveStyle(this.target, property)
      });
    }
    this.target.style.setProperty("min-height", "0", "important");
    this.target.style.setProperty("max-height", "none", "important");
    this.target.style.setProperty("resize", "none", "important");

    const grip = document.createElement("div");
    grip.setAttribute(RESIZE_ATTRIBUTE, "");
    grip.setAttribute("role", "separator");
    grip.setAttribute("aria-orientation", "horizontal");
    grip.setAttribute("aria-label", label);
    grip.setAttribute("aria-valuemin", `${MIN_RESIZE_HEIGHT}`);
    grip.title = label;
    grip.tabIndex = 0;
    const styles: Record<string, string> = {
      display: "flex",
      position: "relative",
      "box-sizing": "border-box",
      width: "100%",
      height: "16px",
      "min-height": "16px",
      "max-height": "16px",
      margin: "0",
      padding: "0",
      border: "0",
      "align-items": "center",
      "justify-content": "center",
      background: "rgba(127, 127, 127, 0.12)",
      color: "inherit",
      cursor: "ns-resize",
      "touch-action": "none",
      "user-select": "none",
      "outline-offset": "-2px"
    };
    for (const [property, value] of Object.entries(styles)) {
      grip.style.setProperty(property, value, "important");
    }
    const mark = document.createElement("span");
    mark.setAttribute("aria-hidden", "true");
    mark.style.setProperty("display", "block", "important");
    mark.style.setProperty("width", "36px", "important");
    mark.style.setProperty("height", "3px", "important");
    mark.style.setProperty("border-radius", "2px", "important");
    mark.style.setProperty("background", "currentColor", "important");
    mark.style.setProperty("pointer-events", "none", "important");
    grip.append(mark);
    this.resizeGrip = grip;
    grip.addEventListener("pointerdown", this.startResize);
    grip.addEventListener("pointermove", this.moveResize);
    grip.addEventListener("pointerup", this.finishResize);
    grip.addEventListener("pointercancel", this.finishResize);
    grip.addEventListener("lostpointercapture", this.finishResize);
    grip.addEventListener("keydown", this.keyResize);
    this.placeResizeGrip();
    this.setBaseHeight(initialHeight);
  }

  private placeResizeGrip(): void {
    const grip = this.resizeGrip;
    if (!grip || !this.target.isConnected) return;
    const anchor =
      this.extraHeight > 0 && this.spacer?.isConnected
        ? this.spacer
        : this.target;
    if (anchor.nextElementSibling !== grip) {
      anchor.insertAdjacentElement("afterend", grip);
    }
  }

  private setBaseHeight(height: number): void {
    if (!this.resizeGrip || this.destroyed || this.modal) return;
    const next = Math.max(MIN_RESIZE_HEIGHT, Math.round(height));
    const style = getComputedStyle(this.target);
    // Preserve native box sizing (and thus width) while requesting a border box.
    const inset =
      style.boxSizing === "border-box"
        ? 0
        : (parseFloat(style.paddingTop) || 0) +
          (parseFloat(style.paddingBottom) || 0) +
          (parseFloat(style.borderTopWidth) || 0) +
          (parseFloat(style.borderBottomWidth) || 0);
    this.target.style.setProperty(
      "height",
      `${Math.max(0, next - inset)}px`,
      "important"
    );
    this.resizeHeight = next;
    this.resizeGrip.setAttribute("aria-valuenow", `${next}`);
    this.schedule();
  }

  private readonly startResize = (event: PointerEvent): void => {
    const grip = this.resizeGrip;
    if (
      !grip ||
      this.destroyed ||
      this.modal ||
      this.resizeDrag ||
      !event.isPrimary ||
      event.button !== 0
    ) {
      return;
    }
    try {
      grip.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    event.preventDefault();
    grip.focus({ preventScroll: true });
    this.resizeDrag = {
      pointerId: event.pointerId,
      startY: event.clientY + window.scrollY,
      startHeight: this.target.getBoundingClientRect().height
    };
  };

  private readonly moveResize = (event: PointerEvent): void => {
    const drag = this.resizeDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    this.setBaseHeight(
      drag.startHeight + event.clientY + window.scrollY - drag.startY
    );
  };

  private readonly finishResize = (event: PointerEvent): void => {
    if (this.resizeDrag?.pointerId === event.pointerId) {
      this.stopResize();
    }
  };

  private stopResize(): void {
    const drag = this.resizeDrag;
    this.resizeDrag = null;
    if (drag && this.resizeGrip?.hasPointerCapture(drag.pointerId)) {
      this.resizeGrip.releasePointerCapture(drag.pointerId);
    }
  }

  private readonly keyResize = (event: KeyboardEvent): void => {
    if (this.destroyed || this.modal) return;
    if (event.key === "Escape") {
      this.stopResize();
      return;
    }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    this.stopResize();
    const step = event.shiftKey ? 50 : 20;
    this.setBaseHeight(
      this.resizeHeight + (event.key === "ArrowUp" ? -step : step)
    );
  };

  /**
   * Hide the site's fixed/sticky elements that intersect the viewport while a
   * dialog is open. visibility keeps their layout, so nothing reflows.
   */
  private hideChromeAboveModal(): void {
    try {
      for (const element of document.body.querySelectorAll<HTMLElement>("*")) {
        if (this.wrapper.contains(element) || element.contains(this.wrapper)) {
          continue;
        }
        const style = getComputedStyle(element);
        if (style.position !== "fixed" && style.position !== "sticky") continue;
        if (style.visibility === "hidden") continue;
        const rect = element.getBoundingClientRect();
        if (
          rect.width < 1 ||
          rect.height < 1 ||
          rect.bottom <= 0 ||
          rect.top >= window.innerHeight ||
          rect.right <= 0 ||
          rect.left >= window.innerWidth
        ) {
          continue;
        }
        this.modalHiddenChrome.push({
          element,
          visibility: saveStyle(element, "visibility")
        });
        element.style.setProperty("visibility", "hidden", "important");
      }
    } catch {
      // A hostile DOM shape must not prevent the dialog from opening.
    }
  }

  /**
   * A transformed/contained ancestor clips a fixed overlay even when the
   * overlay itself is viewport-sized; unclip the chain for the modal's life.
   */
  private unclipModalAncestors(): void {
    let node = this.wrapper.parentElement;
    while (node && node !== document.body) {
      const style = getComputedStyle(node);
      if (
        style.overflow !== "visible" ||
        style.contain !== "none" ||
        style.clipPath !== "none"
      ) {
        this.modalUnclipped.push({
          element: node,
          overflowX: saveStyle(node, "overflow-x"),
          overflowY: saveStyle(node, "overflow-y"),
          contain: saveStyle(node, "contain"),
          clipPath: saveStyle(node, "clip-path")
        });
        node.style.setProperty("overflow", "visible", "important");
        node.style.setProperty("contain", "none", "important");
        node.style.setProperty("clip-path", "none", "important");
      }
      node = node.parentElement;
    }
  }

  private restoreModalAncestors(): void {
    for (const entry of this.modalUnclipped) {
      if (!entry.element.isConnected) continue;
      restoreStyle(entry.element, "overflow-x", entry.overflowX);
      restoreStyle(entry.element, "overflow-y", entry.overflowY);
      restoreStyle(entry.element, "contain", entry.contain);
      restoreStyle(entry.element, "clip-path", entry.clipPath);
    }
    this.modalUnclipped = [];
  }

  private restoreModalChrome(): void {
    for (const entry of this.modalHiddenChrome) {
      if (entry.element.isConnected) {
        restoreStyle(entry.element, "visibility", entry.visibility);
      }
    }
    this.modalHiddenChrome = [];
  }

  private updateGeometry(): void {
    if (this.modal) return;
    if (this.destroyed || !this.target.isConnected || !this.parent.isConnected) {
      return;
    }
    const targetRect = this.target.getBoundingClientRect();
    const parentRect = this.parent.getBoundingClientRect();
    const width = Math.max(0, targetRect.width);
    const height = Math.max(0, targetRect.height);
    if (width < 1 || height < 1) {
      this.wrapper.style.setProperty("visibility", "hidden", "important");
      return;
    }

    const left =
      targetRect.left -
      parentRect.left -
      this.parent.clientLeft +
      this.parent.scrollLeft;
    const top =
      targetRect.top -
      parentRect.top -
      this.parent.clientTop +
      this.parent.scrollTop;

    this.wrapper.style.setProperty("left", `${left}px`, "important");
    this.wrapper.style.setProperty("top", `${top}px`, "important");
    this.wrapper.style.setProperty("width", `${width}px`, "important");
    this.wrapper.style.setProperty(
      "height",
      `${height + this.extraHeight}px`,
      "important"
    );
    this.wrapper.style.setProperty("visibility", "visible", "important");
  }

  setExtraHeight(height: number): void {
    if (this.destroyed) return;
    const next = Number.isFinite(height)
      ? Math.min(MAX_EXTRA_HEIGHT, Math.max(0, Math.round(height)))
      : 0;
    if (next === this.extraHeight && (next === 0 || this.spacer?.isConnected)) {
      return;
    }
    this.extraHeight = next;
    if (next <= 0) {
      this.spacer?.remove();
    } else {
      const spacer = this.spacer ?? this.createSpacer();
      spacer.style.setProperty("height", `${next}px`, "important");
      if (!spacer.isConnected && this.target.isConnected) {
        this.target.insertAdjacentElement("afterend", spacer);
      }
    }
    this.placeResizeGrip();
    this.schedule();
  }

  private createSpacer(): HTMLDivElement {
    const spacer = document.createElement("div");
    spacer.setAttribute(SPACER_ATTRIBUTE, "");
    spacer.style.setProperty("display", "block", "important");
    spacer.style.setProperty("margin", "0", "important");
    spacer.style.setProperty("padding", "0", "important");
    spacer.style.setProperty("border", "0", "important");
    spacer.style.setProperty("visibility", "hidden", "important");
    spacer.style.setProperty("pointer-events", "none", "important");
    this.spacer = spacer;
    return spacer;
  }

  post(message: ContentToEditor): boolean {
    if (this.destroyed) return false;
    let serialised: string;
    try {
      serialised = JSON.stringify(message);
    } catch {
      return false;
    }
    if (new TextEncoder().encode(serialised).byteLength > SITE_MESSAGE_LIMIT) {
      return false;
    }
    const windowProxy = this.iframe.contentWindow;
    if (!windowProxy) return false;
    try {
      windowProxy.postMessage(message, this.origin);
      return true;
    } catch {
      return false;
    }
  }

  setModal(active: boolean): void {
    if (this.destroyed || this.modal === active) return;
    this.modal = active;
    if (this.resizeGrip) {
      this.stopResize();
      this.resizeGrip.style.setProperty(
        "visibility",
        active ? "hidden" : "visible",
        "important"
      );
      this.resizeGrip.tabIndex = active ? -1 : 0;
      this.resizeGrip.setAttribute("aria-disabled", `${active}`);
    }
    if (active) {
      this.wrapper.setAttribute("data-modal", "");
      this.wrapper.style.setProperty("position", "fixed", "important");
      this.wrapper.style.setProperty("inset", "0", "important");
      this.wrapper.style.setProperty("left", "0", "important");
      this.wrapper.style.setProperty("top", "0", "important");
      this.wrapper.style.setProperty("width", "100vw", "important");
      this.wrapper.style.setProperty("height", "100vh", "important");
      this.wrapper.style.setProperty("z-index", "2147483647", "important");
      this.wrapper.style.setProperty("background", "transparent", "important");
      this.wrapper.style.setProperty("visibility", "visible", "important");
      this.iframe.style.setProperty("background", "transparent", "important");
      this.unclipModalAncestors();
      // A transformed ancestor makes "fixed" relative to its containing block,
      // so shift the overlay back onto the viewport in those coordinates.
      const rect = this.wrapper.getBoundingClientRect();
      this.wrapper.style.setProperty("left", `${-rect.left}px`, "important");
      this.wrapper.style.setProperty("top", `${-rect.top}px`, "important");
      this.wrapper.style.setProperty(
        "width",
        `${window.innerWidth}px`,
        "important"
      );
      this.wrapper.style.setProperty(
        "height",
        `${window.innerHeight}px`,
        "important"
      );
      // Reparenting would reload the iframe; hide the site's own fixed/sticky
      // chrome that would otherwise paint above the dialog instead.
      this.hideChromeAboveModal();
      return;
    }
    this.wrapper.removeAttribute("data-modal");
    this.restoreModalAncestors();
    this.restoreModalChrome();
    this.wrapper.style.removeProperty("inset");
    this.wrapper.style.removeProperty("width");
    this.wrapper.style.removeProperty("height");
    this.wrapper.style.setProperty("position", "absolute", "important");
    this.wrapper.style.setProperty("z-index", "2", "important");
    this.wrapper.style.setProperty("background", "#1e1e1e", "important");
    this.iframe.style.setProperty("background", "#1e1e1e", "important");
    this.schedule();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.restoreModalAncestors();
    this.restoreModalChrome();
    this.resizeObserver.disconnect();
    window.removeEventListener("resize", this.schedule);
    window.removeEventListener("scroll", this.schedule, { capture: true });
    if (this.frameRequest !== 0) {
      cancelAnimationFrame(this.frameRequest);
      this.frameRequest = 0;
    }
    this.stopResize();
    if (this.resizeGrip) {
      this.resizeGrip.removeEventListener("pointerdown", this.startResize);
      this.resizeGrip.removeEventListener("pointermove", this.moveResize);
      this.resizeGrip.removeEventListener("pointerup", this.finishResize);
      this.resizeGrip.removeEventListener("pointercancel", this.finishResize);
      this.resizeGrip.removeEventListener("lostpointercapture", this.finishResize);
      this.resizeGrip.removeEventListener("keydown", this.keyResize);
      this.resizeGrip.remove();
      this.resizeGrip = null;
    }
    for (const entry of this.savedTargetSizing) {
      restoreStyle(this.target, entry.property, entry.style);
    }
    this.wrapper.remove();
    this.spacer?.remove();
    if (this.target.isConnected) {
      restoreStyle(this.target, "visibility", this.savedTargetVisibility);
    }
    if (this.changedParentPosition && this.parent.isConnected) {
      restoreStyle(this.parent, "position", this.savedParentPosition);
    }
  }
}

/**
 * True when the selector resolves uniquely to a laid-out HTML element. Hidden
 * tab panels (`display: none`, zero area) are not viable overlay targets; the
 * caller retries so an active panel wins over an inactive sibling.
 */
export function selectorHasBox(selector: string): boolean {
  const target = resolveTarget(selector);
  if (!target || !target.isConnected) return false;
  const rect = target.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return false;
  const style = getComputedStyle(target);
  return style.display !== "none" && style.visibility !== "hidden";
}

/**
 * Mount the extension iframe over the adapter-provided slot. Returns null when
 * the selector is missing, ambiguous, or resolves to a disconnected element;
 * the caller then keeps the original editor untouched and reports the state.
 */
export function mountOverlay(options: {
  slot: EditorSlotInfo;
  src: string;
  title: string;
  /** Opt in to native-height resizing for an editor in normal document flow. */
  resizeLabel?: string;
}): OverlayMount | null {
  const target = resolveTarget(options.slot.selector);
  if (!target || !target.isConnected) {
    return null;
  }
  const parent = findOverlayParent(target);
  if (!parent) {
    return null;
  }
  return new ConnectedOverlay(
    options.slot,
    target,
    parent,
    options.src,
    options.title,
    options.resizeLabel
  );
}
