import { isRecord } from "../lsp/json.js";

/*
 * Cross-world protocol for site adapters.
 *
 * MAIN world owns site editor instances; ISOLATED content owns the extension
 * iframe and chrome APIs. Every message is JSON, tagged with `__ma: 1`, bounded
 * in size, and validated against this closed set before dispatch.
 */
export const SITE_PROTOCOL_MARKER = 1;
export const SITE_MESSAGE_LIMIT = 1024 * 1024;
/** Per-field ceiling AtCoder applies to a custom-test submission. */
export const ATCODER_CUSTOM_TEST_TEXT_LIMIT = 512 * 1024;

export type SiteId = "luogu" | "atcoder" | "codeforces" | "hydro" | "generic";
export type EditorKind =
  | "cm6"
  | "ace"
  | "cm5"
  | "monaco"
  | "textarea";
export type TextOrigin = "user" | "sync";
export type SiteRemoteState =
  | "none"
  | "active"
  | "suspended"
  | "reload-required"
  | "unsupported";

/** One sample pair lifted from the task statement; `output` may be empty. */
export interface SiteSelfTestSample {
  readonly input: string;
  readonly output: string;
}

/**
 * One completed custom-test run. The content script bounds every field, so the
 * editor can render it without re-checking sizes.
 */
export interface SiteSelfTestResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number;
  readonly time: string;
  readonly memory: string;
  readonly compileError: boolean;
  readonly truncated: boolean;
}

/** Why a self-test produced no result at all. */
export type SiteSelfTestFailure =
  | "auth"
  | "rejected"
  | "timeout"
  | "network"
  | "busy"
  | "no-source"
  | "no-contest"
  | "no-language"
  | "no-token"
  | "too-large"
  | "unsupported";

/** Terminal state of one self-test request, success or failure. */
export type SiteSelfTestOutcome = {
  readonly requestId: number;
  readonly ok: boolean;
  readonly result?: SiteSelfTestResult;
  readonly failure?: SiteSelfTestFailure;
  readonly detail?: string;
};

export interface EditorSlotInfo {
  slotId: string;
  kind: EditorKind;
  retainedMonaco: boolean;
  /** Unique selector for the element the overlay should cover. */
  selector: string;
}

export interface LanguageOptionInfo {
  optionId: string;
  label: string;
  disabled: boolean;
}

export type SiteCommand =
  | { kind: "locate" }
  | { kind: "configure-generic"; rule: unknown }
  | { kind: "read"; slotId: string }
  | { kind: "write"; slotId: string; text: string; origin: TextOrigin }
  | { kind: "language-options"; slotId: string }
  | { kind: "read-language"; slotId: string }
  | { kind: "select-language"; slotId: string; optionId: string }
  | { kind: "context"; slotId: string }
  | { kind: "site-remote-status" }
  | { kind: "site-remote-configure"; mode: "site" | "local" }
  | { kind: "subscribe"; slotId: string }
  | { kind: "unsubscribe"; slotId: string }
  | { kind: "pretest-target" };

/**
 * Where a site's own self-test entry lives. The extension never assembles
 * these URLs; the page supplies them and they must stay on its origin.
 */
export interface SitePretestTarget {
  /** Submit URL Hydro itself posts a pretest to. */
  readonly submitUrl: string;
  /**
   * WebSocket URL (absolute, or page-relative) on which Hydro pushes
   * `{ rdoc }` snapshots for the issued record.
   */
  readonly connUrl: string;
}

export interface SiteResultData {
  sites?: EditorSlotInfo[];
  text?: string;
  optionId?: string | null;
  options?: LanguageOptionInfo[];
  originKey?: string;
  accountScope?: string;
  problemKey?: string;
  siteRemote?: SiteRemoteState;
  supported?: boolean;
  /** Hydro only: the site's own pretest entry points, as the page declares. */
  pretest?: SitePretestTarget;
}

export interface SiteContext {
  site: SiteId;
  originKey: string;
  accountScope: string;
  problemKey: string;
  slot: EditorSlotInfo;
  initialText: string;
  options: LanguageOptionInfo[];
  optionId: string | null;
  siteRemote: SiteRemoteState;
}

export type MainToContent =
  | {
      __ma: 1;
      type: "ma/site-result";
      requestId: number;
      ok: boolean;
      data?: SiteResultData;
      error?: string;
    }
  | {
      __ma: 1;
      type: "ma/site-event";
      event: "native-change" | "language-change";
      slotId: string;
      text?: string;
      origin?: TextOrigin;
      optionId?: string | null;
    };

export type ContentToMain = {
  __ma: 1;
  type: "ma/site-command";
  requestId: number;
  command: SiteCommand;
};

export type EditorToContent =
  | { __ma: 1; type: "ma/editor-ready" }
  | { __ma: 1; type: "ma/editor-change"; text: string }
  | { __ma: 1; type: "ma/editor-language-request"; standard: string }
  | { __ma: 1; type: "ma/editor-language-select"; optionId: string }
  | { __ma: 1; type: "ma/modal-open" }
  | { __ma: 1; type: "ma/modal-close" }
  | { __ma: 1; type: "ma/editor-ready-session" }
  | { __ma: 1; type: "ma/editor-status"; state: string; detail?: string }
  | {
      __ma: 1;
      type: "ma/selftest-run";
      requestId: number;
      source: string;
      input: string;
    }
  | { __ma: 1; type: "ma/selftest-resize"; height: number };

export type ContentToEditor =
  | { __ma: 1; type: "ma/site-context"; context: SiteContext }
  | { __ma: 1; type: "ma/native-text"; text: string }
  | {
      __ma: 1;
      type: "ma/language-options";
      optionId: string | null;
      options: LanguageOptionInfo[];
    }
  | {
      __ma: 1;
      type: "ma/language-choice";
      standard: string;
      options: LanguageOptionInfo[];
    }
  | { __ma: 1; type: "ma/site-remote"; state: SiteContext["siteRemote"] }
  | {
      __ma: 1;
      type: "ma/selftest-samples";
      samples: SiteSelfTestSample[];
    }
  | {
      __ma: 1;
      type: "ma/selftest-result";
      requestId: number;
      ok: boolean;
      result?: SiteSelfTestResult;
      failure?: SiteSelfTestFailure;
      detail?: string;
    };

export function isMarkedMessage(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && value.__ma === SITE_PROTOCOL_MARKER;
}

export function isEditorToContent(value: unknown): value is EditorToContent {
  if (!isMarkedMessage(value) || typeof value.type !== "string") return false;
  switch (value.type) {
    case "ma/editor-ready":
    case "ma/editor-ready-session":
      return true;
    case "ma/editor-change":
      return typeof value.text === "string" && value.text.length <= SITE_MESSAGE_LIMIT;
    case "ma/editor-language-request":
      return typeof value.standard === "string";
    case "ma/editor-language-select":
      return typeof value.optionId === "string";
    case "ma/modal-open":
    case "ma/modal-close":
      return true;
    case "ma/editor-status":
      return typeof value.state === "string";
    case "ma/selftest-run":
      return (
        Number.isSafeInteger(value.requestId) &&
        (value.requestId as number) > 0 &&
        typeof value.source === "string" &&
        value.source.length <= SITE_MESSAGE_LIMIT &&
        typeof value.input === "string" &&
        value.input.length <= SITE_MESSAGE_LIMIT
      );
    case "ma/selftest-resize":
      return (
        typeof value.height === "number" &&
        Number.isFinite(value.height) &&
        value.height >= 0 &&
        value.height <= 1_024
      );
    default:
      return false;
  }
}

export function isEditorSlotInfo(value: unknown): value is EditorSlotInfo {
  if (!isRecord(value)) return false;
  return (
    typeof value.slotId === "string" &&
    typeof value.selector === "string" &&
    typeof value.retainedMonaco === "boolean" &&
    ["cm6", "ace", "cm5", "monaco", "textarea"].includes(String(value.kind))
  );
}

export function isContentToMain(value: unknown): value is ContentToMain {
  if (!isMarkedMessage(value) || value.type !== "ma/site-command") return false;
  if (!Number.isInteger(value.requestId) || !isRecord(value.command)) return false;
  const command = value.command;
  switch (command.kind) {
    case "locate":
    case "site-remote-status":
    case "pretest-target":
      return true;
    case "configure-generic":
      return isRecord(command.rule);
    case "site-remote-configure":
      return command.mode === "site" || command.mode === "local";
    case "read":
    case "read-language":
    case "context":
    case "subscribe":
    case "unsubscribe":
    case "language-options":
      return typeof command.slotId === "string";
    case "write":
      return (
        typeof command.slotId === "string" &&
        typeof command.text === "string" &&
        command.text.length <= SITE_MESSAGE_LIMIT &&
        (command.origin === "user" || command.origin === "sync")
      );
    case "select-language":
      return (
        typeof command.slotId === "string" &&
        typeof command.optionId === "string"
      );
    default:
      return false;
  }
}

export function isSiteSelfTestResult(value: unknown): value is SiteSelfTestResult {
  if (!isRecord(value)) return false;
  return (
    typeof value.stdout === "string" &&
    typeof value.stderr === "string" &&
    typeof value.time === "string" &&
    typeof value.memory === "string" &&
    Number.isInteger(value.exitCode) &&
    typeof value.compileError === "boolean" &&
    typeof value.truncated === "boolean"
  );
}

const SELF_TEST_FAILURES: Record<SiteSelfTestFailure, true> = {
  auth: true,
  rejected: true,
  timeout: true,
  network: true,
  busy: true,
  "no-contest": true,
  "no-language": true,
  "no-source": true,
  "no-token": true,
  "too-large": true,
  unsupported: true
};

export function isSiteSelfTestFailure(
  value: unknown
): value is SiteSelfTestFailure {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(SELF_TEST_FAILURES, value)
  );
}

export function isContentToEditor(value: unknown): value is ContentToEditor {
  if (!isMarkedMessage(value) || typeof value.type !== "string") return false;
  if (value.type === "ma/native-text") return typeof value.text === "string";
  if (value.type === "ma/selftest-samples") {
    const samples = value.samples;
    return (
      Array.isArray(samples) &&
      samples.length <= 20 &&
      samples.every(
        (entry) =>
          isRecord(entry) &&
          typeof entry.input === "string" &&
          typeof entry.output === "string"
      )
    );
  }
  if (value.type === "ma/selftest-result") {
    if (
      !Number.isSafeInteger(value.requestId) ||
      (value.requestId as number) <= 0 ||
      typeof value.ok !== "boolean"
    ) {
      return false;
    }
    if (value.ok) {
      return isSiteSelfTestResult(value.result);
    }
    return (
      isSiteSelfTestFailure(value.failure) &&
      (value.detail === undefined || typeof value.detail === "string")
    );
  }
  if (value.type === "ma/site-remote") {
    return ["none", "active", "suspended", "reload-required", "unsupported"].includes(
      String(value.state)
    );
  }
  if (value.type === "ma/language-options") {
    return Array.isArray(value.options);
  }
  if (value.type === "ma/language-choice") {
    return typeof value.standard === "string" && Array.isArray(value.options);
  }
  if (value.type === "ma/site-context") {
    return isRecord(value.context) && isEditorSlotInfo(value.context.slot);
  }
  return false;
}
