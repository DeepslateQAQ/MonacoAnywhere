/*
 * Shared native-DOM UI primitives for MonacoAnywhere surfaces.
 *
 * These helpers never interpret HTML: children are appended as text nodes or
 * DOM nodes, and attribute/property names are applied explicitly. No
 * framework and no string-to-markup path is provided.
 */
import createDialog from "material/components/dialog";
import createLoadingIndicator from "material/components/loading-indicator";

import { applyUiTheme, stopFollowingSystem } from "./editor-accent.js";
import { t } from "./i18n.js";

export type ElementChild = Node | string | number | null | false;

export interface DialogOptions {
  /** Localized confirm label. Defaults to common.confirm. */
  confirm?: string;
  /** Localized cancel label. Defaults to common.cancel. */
  cancel?: string;
  /** Explicit UI host for asynchronous dialogs when focus is outside the toolbar. */
  host?: ShadowRoot | HTMLElement;
  /** Extra class on the dialog element, for page-specific layouts. */
  className?: string;
}

export interface StatusOptions {
  kind: "info" | "error";
  text: string;
}

export interface LoadingIndicatorOptions {
  label: string;
  contained?: boolean;
}

const FORBIDDEN_PROPERTY_NAMES: Record<string, true> = {
  innerHTML: true,
  outerHTML: true,
  dangerouslySetInnerHTML: true
};

function applyClassName(node: HTMLElement, value: unknown): void {
  if (Array.isArray(value)) {
    node.className = value
      .filter((part): part is string => typeof part === "string" && part.trim() !== "")
      .join(" ");
    return;
  }
  node.className = String(value);
}

function applyStyle(node: HTMLElement, value: unknown): void {
  if (typeof value === "string") {
    node.style.cssText = value;
    return;
  }
  if (value && typeof value === "object") {
    Object.assign(node.style, value as Partial<CSSStyleDeclaration>);
  }
}

function applyDataset(node: HTMLElement, value: unknown): void {
  if (value && typeof value === "object") {
    Object.assign(node.dataset, value as Record<string, string>);
  }
}

function isAttributeName(name: string): boolean {
  return (
    name.startsWith("aria-") ||
    name.startsWith("data-") ||
    name === "role" ||
    name === "slot" ||
    name === "part" ||
    name.includes("-")
  );
}

/**
 * Create an element from native properties, attributes and event handlers.
 *
 * Property names are native (`onclick`, `onchange`, `value`, `checked`, …).
 * `class`/`className`, `style`, `dataset`, `aria-*` and `data-*` are accepted.
 * Children are appended as text or nodes; HTML strings are never parsed.
 */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  children: readonly ElementChild[] = []
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  const writable = node as unknown as Record<string, unknown>;

  for (const child of children) {
    if (child === null || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }

  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (FORBIDDEN_PROPERTY_NAMES[name]) {
      throw new TypeError(`el(${tag}): ${name} is not allowed; pass nodes as children`);
    }

    if (name === "class" || name === "className") {
      applyClassName(node, value);
    } else if (name === "style") {
      applyStyle(node, value);
    } else if (name === "dataset") {
      applyDataset(node, value);
    } else if (name.startsWith("on") && name.length > 2 && typeof value === "function") {
      node.addEventListener(name.slice(2).toLowerCase(), value as EventListener);
    } else if (isAttributeName(name)) {
      if (value === false) {
        node.removeAttribute(name);
      } else {
        node.setAttribute(name, value === true ? "true" : String(value));
      }
    } else if (typeof value === "boolean") {
      if (typeof writable[name] === "boolean") {
        writable[name] = value;
      } else if (value) {
        node.setAttribute(name, "");
      }
    } else if (name in node) {
      writable[name] = value;
    } else {
      node.setAttribute(name, String(value));
    }
  }

  return node;
}

function deepActiveElement(): HTMLElement | null {
  let active: Element | null = document.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active instanceof HTMLElement ? active : null;
}

function setPageModal(open: boolean): void {
  if (window.parent === window) return;
  document.body.classList.toggle("ma-modal-mode", open);
  try {
    window.parent.postMessage(
      { __ma: 1, type: open ? "ma/modal-open" : "ma/modal-close" },
      "*"
    );
  } catch {
    // A detached parent leaves the dialog usable inside the editor iframe.
  }
}

/**
 * Open a modal native <dialog> and resolve with the confirm choice.
 *
 * Escape, the scrim and the cancel button resolve false; the confirm button
 * resolves true. Focus returns to the element that opened the dialog.
 */
export async function openDialog(
  title: string,
  body: Node | string,
  opts: DialogOptions = {}
): Promise<boolean> {
  const previouslyFocused = deepActiveElement();
  const root = previouslyFocused?.getRootNode();
  const host = opts.host ?? (root instanceof ShadowRoot ? root : document.body);
  const focusedUi = previouslyFocused?.closest<HTMLElement>(".ma-ui");
  const themeRoot = focusedUi && host.contains(focusedUi)
    ? focusedUi
    : host instanceof HTMLElement && host.matches(".ma-ui")
      ? host
      : host.querySelector<HTMLElement>(".ma-ui");

  const scope = el("div", { class: "ma-ui ma-dialog-scope" });
  const mode = themeRoot?.dataset.themeMode;
  const { promise, resolve } = Promise.withResolvers<boolean>();
  let accepted = false;
  const dialog = createDialog({
    title,
    role: "dialog",
    class: `ma-dialog${opts.className ? ` ${opts.className}` : ""}`,
    layer: "top",
    container: scope,
    buttons: [
      { text: opts.cancel ?? t("common.cancel"), variant: "text" },
      {
        text: opts.confirm ?? t("common.confirm"),
        variant: "filled",
        onClick: () => { accepted = true; }
      }
    ]
  });
  try {
    // The factory's string content option accepts markup. Drafts and site
    // messages must stay text, and mounted Monaco models need their DOM nodes.
    const content = dialog.getContentElement()!;
    content.append(body);
    dialog.element.setAttribute("aria-describedby", content.id);
    dialog.on("close", () => resolve(accepted));
    applyUiTheme(scope, mode === "light" || mode === "dark" ? mode : null,
      themeRoot?.dataset.editorTheme ?? null);
    host.append(scope);
    setPageModal(true);
    dialog.open();
    return await promise;
  } finally {
    dialog.destroy();
    stopFollowingSystem(scope);
    scope.remove();
    setPageModal(false);
    if (previouslyFocused?.isConnected) previouslyFocused.focus();
  }
}

/**
 * Update a live status region. Errors become assertive alerts; informational
 * updates remain polite status messages.
 */
export function setStatus(node: HTMLElement, status: StatusOptions): void {
  node.setAttribute("role", status.kind === "error" ? "alert" : "status");
  node.setAttribute(
    "aria-live",
    status.kind === "error" ? "assertive" : "polite"
  );
  node.setAttribute("aria-atomic", "true");
  node.dataset.kind = status.kind;
  node.textContent = status.text;
}

/** The caller owns the animated canvas and destroys it when loading ends. */
export function loadingIndicator({ label, contained }: LoadingIndicatorOptions) {
  return createLoadingIndicator({ ariaLabel: label, contained });
}
