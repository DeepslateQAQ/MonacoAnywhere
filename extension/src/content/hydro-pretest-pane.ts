/*
 * Hide Hydro's built-in pretest panel while MonacoAnywhere drives the editor.
 *
 * Two pretest UIs side by side are noise, so the site's own panel is closed for
 * as long as the overlay is mounted. The panel is an Allotment view that is
 * absolutely positioned, so hiding its contents would only leave an empty band
 * behind: the panel is closed through Hydro's own toggle instead, which lets
 * Allotment reflow the layout itself. The toggle is then hidden so the panel
 * cannot be reopened from the toolbar (or with its Alt+P hotkey), and restored
 * together with the panel on teardown.
 *
 * The panel's own "Run Pretest" button (F9) is hidden with it, because it
 * would feed the panel we just closed; Hydro's submit button is untouched.
 *
 * Everything here is scoped to Hydro's scratchpad markers; nothing else on the
 * page is touched and no state is written back to Hydro.
 */

const DATA_INPUT = ".scratchpad__data-input";
/** The toolbar's "Toggle Pretest Panel" button (ScratchpadToolbarContainer). */
const TOGGLE_SELECTOR = '[data-global-hotkey="alt+p"]';
/**
 * The toolbar's "Run Pretest" button. It feeds Hydro's own pretest panel, so it
 * goes with the panel; the site's submit flow (F10) is untouched.
 */
const RUN_BUTTON_SELECTOR = '[data-global-hotkey="f9"]';
const HIDDEN_ATTRIBUTE = "data-ma-hidden-pretest";
/** Hydro re-renders around a click; do not fight its own state transitions. */
const CLOSE_RETRY_MS = 1_000;

interface PreviousDisplay {
  readonly value: string;
  readonly priority: string;
}

function hide(element: Element, saved: Map<Element, PreviousDisplay>): void {
  if (saved.has(element)) return;
  const style = (element as Partial<HTMLElement>).style;
  saved.set(element, {
    value: style?.getPropertyValue("display") ?? "",
    priority: style?.getPropertyPriority("display") ?? ""
  });
  element.setAttribute(HIDDEN_ATTRIBUTE, "");
  style?.setProperty("display", "none", "important");
}

function show(element: Element, previous: PreviousDisplay | undefined): void {
  element.removeAttribute(HIDDEN_ATTRIBUTE);
  const style = (element as Partial<HTMLElement>).style;
  if (!style) return;
  if (previous && previous.value.length > 0) {
    style.setProperty("display", previous.value, previous.priority);
  } else {
    style.removeProperty("display");
  }
}

/**
 * Whether Hydro's pretest panel is open, by the site's own signal.
 *
 * The toggle's `activated` class flips immediately, while the pane's DOM
 * lingers through Allotment's close animation; reading the pane's presence as
 * "open" would click again mid-animation and reopen what we just closed.
 */
export function isHydroPretestPanelOpen(doc: Document): boolean {
  const button = doc.querySelector<HTMLElement>(TOGGLE_SELECTOR);
  if (button) return button.classList.contains("activated");
  return doc.querySelector(DATA_INPUT) !== null;
}

/**
 * Close Hydro's pretest panel and hide its toggle while the overlay is mounted.
 * Returns a restore function that puts the page back as it was found.
 */
export function hideHydroPretestPane(doc: Document): () => void {
  const hidden = new Map<Element, PreviousDisplay>();
  const toggle = (): HTMLElement | null =>
    doc.querySelector<HTMLElement>(TOGGLE_SELECTOR);
  const panelVisible = (): boolean => isHydroPretestPanelOpen(doc);
  const wasVisible = panelVisible();
  let closedAnything = false;
  let lastClose = 0;

  const sync = (): void => {
    const button = toggle();
    const now = Date.now();
    if (panelVisible() && now - lastClose >= CLOSE_RETRY_MS) {
      lastClose = now;
      closedAnything = true;
      button?.click();
    }
    if (button) hide(button, hidden);
    for (const run of doc.querySelectorAll<HTMLElement>(RUN_BUTTON_SELECTOR)) {
      hide(run, hidden);
    }
  };

  sync();

  let observer: MutationObserver | null = null;
  function restore(): void {
    observer?.disconnect();
    observer = null;
    for (const [element, previous] of hidden) show(element, previous);
    hidden.clear();
    // Put Hydro back the way it was found: reopen only what we closed.
    if (wasVisible && closedAnything) toggle()?.click();
  }

  const root = doc.body ?? doc.documentElement;
  if (typeof MutationObserver !== "undefined" && root) {
    let scheduled = false;
    observer = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      queueMicrotask(() => {
        scheduled = false;
        if (observer) sync();
      });
    });
    observer.observe(root, { childList: true, subtree: true, attributes: true });
  }
  return restore;
}
