import type { ThemePreference } from "../background/state.js";
import { editorThemePrimaryColor } from "../editor/editor-themes.js";

const followers = new WeakMap<HTMLElement, () => void>();

/** Material's named palettes require an explicit mode, including inside shadow roots. */
export function applyUiTheme(
  root: HTMLElement | null,
  preference: ThemePreference | null,
  editorTheme: string | null
): void {
  if (!root) return;
  root.dataset.theme = "expressive";
  const accent = editorThemePrimaryColor(editorTheme);
  if (editorTheme && accent) {
    root.dataset.editorTheme = editorTheme;
    root.style.setProperty("--ma-editor-accent", accent);
  } else {
    delete root.dataset.editorTheme;
    root.style.removeProperty("--ma-editor-accent");
  }

  if (preference === "dark" || preference === "light") {
    stopFollowingSystem(root);
    root.dataset.themeMode = preference;
  } else if (!followers.has(root)) {
    const dark = matchMedia("(prefers-color-scheme: dark)");
    const update = () => { root.dataset.themeMode = dark.matches ? "dark" : "light"; };
    update();
    dark.addEventListener("change", update);
    followers.set(root, () => dark.removeEventListener("change", update));
  }
}

/** Transient surfaces such as the site picker can disappear before the document. */
export function stopFollowingSystem(root: HTMLElement): void {
  followers.get(root)?.();
  followers.delete(root);
}
