import createSnackbar, { type SnackbarComponent } from "material/components/snackbar";

import { t } from "./i18n.js";

export interface SnackbarAction {
  label: string;
  run: () => void;
}

interface SnackbarOptions {
  kind?: "info" | "error";
  action?: SnackbarAction;
}

/** Only the latest notice may act on the current editor or page. */
export class Snackbar {
  private current: SnackbarComponent | null = null;

  constructor(private readonly root: HTMLElement) {
    root.ownerDocument.defaultView?.addEventListener("pagehide", () => this.clear(), { once: true });
  }

  show(text: string, { kind = "info", action }: SnackbarOptions = {}): void {
    this.clear();
    if (!text) return;
    const persistent = action !== undefined || kind === "error";
    const snackbar = createSnackbar({
      message: text,
      action: action?.label,
      dismissible: persistent,
      closeLabel: t("common.dismiss"),
      duration: persistent ? "indefinite" : "short",
      // F8 belongs to Monaco's next-diagnostic command.
      focusShortcut: false,
      layer: "top",
      onClose: ({ reason }) => {
        if (this.current !== snackbar) return;
        this.current = null;
        // Let the library finish dispatching `dismiss` to its queue first.
        queueMicrotask(() => snackbar.destroy());
        if (reason === "action") action?.run();
      }
    });
    // Top-layer popovers stay in their original tree and inherit its theme.
    this.root.append(snackbar.element);
    this.current = snackbar;
    snackbar.show();
  }

  clear(): void {
    this.current?.destroy();
    this.current = null;
  }
}
