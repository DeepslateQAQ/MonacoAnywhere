/*
 * Site-mode toolbar: the real C++ standard selector and nothing else. Backend,
 * remote state, and site-service switching live in the extension popup.
 *
 * Nothing here writes to the site or the language session. A standard change
 * is a request; a multi-option response is an explicit user choice.
 */

import createRadios from "material/components/radios";

import {
  STANDARDS,
  isStandard,
  standardLabel,
  type Standard
} from "../profiles/types.js";
import type { LanguageOptionInfo, SiteContext } from "../shared/site-protocol.js";
import { t } from "../ui/i18n.js";
import { el, openDialog } from "../ui/primitives.js";
import type { SiteProfileLookup } from "./site-profile.js";

export interface SiteToolbarNodes {
  standardSelect: HTMLSelectElement;
}

export interface SiteToolbarState {
  context: SiteContext | null;
  profile: SiteProfileLookup;
  available: ReadonlyMap<Standard, readonly LanguageOptionInfo[]>;
  /** A local blank workspace has no site, but its standard selector is active. */
  standalone?: boolean;
}

export type LanguageChoiceOutcome =
  | { readonly kind: "selected"; readonly option: LanguageOptionInfo }
  | { readonly kind: "cancelled" }
  | { readonly kind: "unavailable" };

/** Populate the fixed seven-standard selector once. */
export function buildStandardOptions(select: HTMLSelectElement): void {
  select.replaceChildren(
    el("option", { value: "", disabled: true }, [t("editor.site.standardPlaceholder")])
  );
  for (const standard of STANDARDS) {
    select.append(
      el("option", { value: standard }, [standardLabel(standard)])
    );
  }
}

export function renderSiteToolbar(
  nodes: SiteToolbarNodes,
  state: SiteToolbarState
): void {
  const selected =
    state.profile.kind === "profile"
      ? state.profile.profile.standard
      : null;

  const placeholder = Array.from(nodes.standardSelect.options).find(
    (option) => option.value === ""
  );
  if (placeholder) {
    placeholder.textContent = t("editor.site.standardPlaceholder");
  }
  for (const option of Array.from(nodes.standardSelect.options)) {
    const standard = option.value;
    if (standard === "") continue;
    option.disabled =
      !isStandard(standard) || !state.available.has(standard);
  }
  if (selected) {
    nodes.standardSelect.value = selected;
  } else {
    nodes.standardSelect.value = "";
  }
  nodes.standardSelect.disabled =
    (state.context === null && state.standalone !== true) ||
    state.available.size === 0;
  nodes.standardSelect.setAttribute(
    "aria-label",
    t("editor.site.standardLabel")
  );
}

/**
 * Ask the user to pick one of the site's compiler options. The dialog is
 * modal and read-only apart from the radio selection; disabled site options
 * stay visible but cannot be chosen.
 */
export async function chooseLanguageOption(
  standard: Standard,
  options: readonly LanguageOptionInfo[]
): Promise<LanguageChoiceOutcome> {
  const firstEnabled = options.find((option) => !option.disabled);
  if (!firstEnabled) {
    return { kind: "unavailable" };
  }

  const radios = createRadios({
    name: "ma-site-language-choice",
    value: firstEnabled.optionId,
    options: options.map((option) => ({
      value: option.optionId,
      label: option.label.trim() || option.optionId,
      disabled: option.disabled
    }))
  });
  const legend = el("legend", { id: "ma-site-language-legend" }, [
    t("editor.site.choiceLegend")
  ]);
  radios.element.setAttribute("aria-labelledby", legend.id);

  const body = el("div", { style: { display: "grid", gap: "12px" } }, [
    el("p", {}, [
      t("editor.site.choiceBody", { standard: standardLabel(standard) })
    ]),
    el("fieldset", { class: "ma-editor-choices" }, [legend, radios.element])
  ]);
  try {
    const accepted = await openDialog(
      t("editor.site.choiceTitle"),
      body,
      { confirm: t("editor.site.choiceConfirm") }
    );
    if (!accepted) return { kind: "cancelled" };
    const selected = radios.getSelected();
    const option = options.find((candidate) => candidate.optionId === selected?.value);
    return option && !option.disabled
      ? { kind: "selected", option }
      : { kind: "unavailable" };
  } finally {
    radios.destroy();
  }
}
