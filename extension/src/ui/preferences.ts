import { createButtonGroup } from "material/components/button-group";

import { EDITOR_THEMES } from "../editor/editor-themes.js";
import { t, type MessageKey } from "./i18n.js";

/** One connected choice group for the popup and settings. The popup can
 * point to its visible label and add radio semantics for its single tab stop. */
export function createChoiceGroup(
  host: HTMLElement,
  label: MessageKey | HTMLElement,
  choices: ReadonlyArray<readonly [string, MessageKey]>
) {
  const group = createButtonGroup({
    kind: "connected",
    variant: "tonal",
    size: "m",
    selection: "single",
    required: true,
    equalWidth: true,
    ariaLabel: typeof label === "string" ? t(label) : undefined,
    buttons: choices.map(([value, key]) => ({
      value,
      text: t(key),
      icon: '<span class="ma-icon" aria-hidden="true">check</span>'
    }))
  });
  if (typeof label === "string") {
    group.element.dataset.i18nAriaLabel = label;
  } else {
    group.element.setAttribute("aria-labelledby", label.id);
  }
  choices.forEach(([, key], index) => {
    group.buttons[index]!.text.getElement()!.dataset.i18n = key;
  });
  group.element.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const { buttons } = group;
    const index = buttons.findIndex(({ element }) => element === event.target);
    if (index < 0 || buttons[index]!.element.ariaDisabled === "true") return;
    const count = buttons.length;
    let next: number;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowUp": next = (index + count - 1) % count; break;
      case "ArrowRight":
      case "ArrowDown": next = (index + 1) % count; break;
      case "Home": next = 0; break;
      case "End": next = count - 1; break;
      default: return;
    }
    event.preventDefault();
    const button = buttons[next]!.element;
    button.focus();
    button.click();
  });
  host.append(group.element);
  return group;
}

export function populateEditorThemes(select: HTMLSelectElement): void {
  for (const name of ["vscode", "catppuccin"] as const) {
    const group = document.createElement("optgroup");
    group.label = name === "vscode" ? "VS Code" : "Catppuccin";
    for (const theme of EDITOR_THEMES) {
      if (theme.group === name) group.append(new Option(theme.label, theme.id));
    }
    select.append(group);
  }
}
