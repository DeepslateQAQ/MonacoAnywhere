/*
 * AtCoder custom-test transport.
 *
 * AtCoder's own "Custom Test" feature compiles and runs a program with a
 * caller-supplied stdin and returns the process output. It is the only way to
 * run code for a self-test here: this extension ships clangd, not a compiler.
 *
 * The protocol was observed on the live site:
 *   POST /contests/<contest>/custom_test/submit/json  (form body) -> 200 + ""
 *   GET  /contests/<contest>/custom_test/json?reload=true -> { Result, Stdout,
 *        Stderr, Interval? }
 * `Interval` present means "still running, poll again in that many ms". The
 * result is keyed by `Result.Id`, so a run started before this one must not be
 * reported; a baseline read before submitting takes care of that.
 *
 * Everything here is injected for testing: fetch, sleep, clock. No DOM access
 * and no chrome API, so the content script decides the session and the limits.
 */

import { isRecord } from "../lsp/json.js";
import type { SiteSelfTestResult } from "../shared/site-protocol.js";

export type CustomTestFailureKind = "auth" | "rejected" | "timeout" | "network";

export class CustomTestError extends Error {
  readonly kind: CustomTestFailureKind;
  readonly detail?: string;

  constructor(kind: CustomTestFailureKind, detail?: string) {
    super(detail === undefined ? kind : `${kind}: ${detail}`);
    this.name = "CustomTestError";
    this.kind = kind;
    if (detail !== undefined) {
      this.detail = detail;
    }
  }
}

export interface CustomTestOptions {
  readonly contest: string;
  readonly csrfToken: string;
  readonly languageId: string;
  readonly source: string;
  readonly input: string;
  readonly signal?: AbortSignal;
  readonly fetchImpl?: typeof fetch;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  readonly now?: () => number;
  /** Overall budget for submit + polling. Defaults to 60 s. */
  readonly timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 60_000;
const MIN_INTERVAL_MS = 100;
const MAX_INTERVAL_MS = 5_000;
const STALE_RETRY_MS = 300;
const MAX_DETAIL_LENGTH = 500;
const ATCODER_ORIGIN = "https://atcoder.jp/";

function isLoginUrl(url: string): boolean {
  try {
    return new URL(url, ATCODER_ORIGIN).pathname.startsWith("/login");
  } catch {
    return false;
  }
}

/** Turn AtCoder's error markup into one short line of readable text. */
function plainText(markup: string): string {
  return markup
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, MAX_DETAIL_LENGTH);
}

function asFailure(error: unknown): CustomTestError {
  if (error instanceof CustomTestError) {
    return error;
  }
  if (error instanceof Error && error.name === "AbortError") {
    return new CustomTestError("timeout");
  }
  const message = error instanceof Error ? error.message : String(error);
  return new CustomTestError("network", message.slice(0, MAX_DETAIL_LENGTH));
}

function sleepFor(ms: number, signal?: AbortSignal): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  if (signal?.aborted) {
    reject(new CustomTestError("timeout"));
    return promise;
  }
  const onAbort = (): void => {
    clearTimeout(timer);
    reject(new CustomTestError("timeout"));
  };
  const timer = setTimeout(() => {
    signal?.removeEventListener("abort", onAbort);
    resolve();
  }, ms);
  signal?.addEventListener("abort", onAbort, { once: true });
  return promise;
}

function resultRecord(payload: unknown): Record<string, unknown> | null {
  if (!isRecord(payload) || !isRecord(payload.Result)) {
    return null;
  }
  return payload.Result;
}

function resultId(payload: unknown): number {
  const result = resultRecord(payload);
  const id = result?.Id;
  return typeof id === "number" && Number.isFinite(id) ? id : 0;
}

/** `Interval` may be a number or a numeric string; clamp it to sane bounds. */
function readInterval(payload: unknown): number | null {
  if (!isRecord(payload)) {
    return null;
  }
  const raw = payload.Interval;
  const value =
    typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  if (!Number.isFinite(value)) {
    return null;
  }
  return Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, Math.round(value)));
}

function mapResult(payload: unknown): SiteSelfTestResult {
  const result = resultRecord(payload) ?? {};
  const stdout = isRecord(payload) && typeof payload.Stdout === "string" ? payload.Stdout : "";
  const stderr = isRecord(payload) && typeof payload.Stderr === "string" ? payload.Stderr : "";
  return {
    stdout,
    stderr,
    exitCode: typeof result.ExitCode === "number" && Number.isInteger(result.ExitCode) ? result.ExitCode : 0,
    time: typeof result.TimeConsumption === "string" ? result.TimeConsumption : "",
    memory: typeof result.MemoryConsumption === "string" ? result.MemoryConsumption : "",
    compileError: typeof result.Error === "string" && result.Error.length > 0,
    truncated: false
  };
}

async function readJson(
  fetchImpl: typeof fetch,
  url: string,
  signal: AbortSignal | undefined
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, {
      credentials: "same-origin",
      signal,
      headers: { Accept: "application/json" }
    });
  } catch (error) {
    throw asFailure(error);
  }
  if (response.status === 401 || (response.redirected && isLoginUrl(response.url))) {
    throw new CustomTestError("auth");
  }
  if (!response.ok) {
    throw new CustomTestError("rejected", `HTTP ${response.status}`);
  }
  try {
    return await response.json();
  } catch (error) {
    throw asFailure(error);
  }
}

/**
 * Run one custom test and resolve with the raw process facts.
 *
 * Rejects with a `CustomTestError` for auth, a rejected submission, a timeout
 * or a transport failure. Verdicts (AC/WA/TLE) are not decided here.
 */
export async function runAtCoderCustomTest(
  options: CustomTestOptions
): Promise<SiteSelfTestResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const sleep = options.sleep ?? sleepFor;
  const now = options.now ?? (() => Date.now());
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const { signal } = options;
  const contest = encodeURIComponent(options.contest);
  const submitUrl = `/contests/${contest}/custom_test/submit/json`;
  const resultUrl = `/contests/${contest}/custom_test/json?reload=true`;

  const baselineId = resultId(await readJson(fetchImpl, resultUrl, signal));

  const body = new URLSearchParams();
  body.set("csrf_token", options.csrfToken);
  body.set("data.LanguageId", options.languageId);
  body.set("sourceCode", options.source);
  body.set("input", options.input);

  let submitted: Response;
  try {
    submitted = await fetchImpl(submitUrl, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8"
      },
      body,
      signal
    });
  } catch (error) {
    throw asFailure(error);
  }
  if (submitted.status === 401 || (submitted.redirected && isLoginUrl(submitted.url))) {
    throw new CustomTestError("auth");
  }
  if (!submitted.ok) {
    throw new CustomTestError("rejected", `HTTP ${submitted.status}`);
  }
  let bodyText: string;
  try {
    bodyText = await submitted.text();
  } catch (error) {
    throw asFailure(error);
  }
  if (bodyText.trim().length > 0) {
    throw new CustomTestError("rejected", plainText(bodyText));
  }

  const deadline = now() + timeoutMs;
  let payload = await readJson(fetchImpl, resultUrl, signal);
  for (;;) {
    const interval = readInterval(payload);
    if (interval === null && resultRecord(payload) && resultId(payload) !== baselineId) {
      return mapResult(payload);
    }
    const remaining = deadline - now();
    if (remaining <= 0) {
      throw new CustomTestError("timeout");
    }
    await sleep(Math.min(interval ?? STALE_RETRY_MS, remaining), signal);
    payload = await readJson(fetchImpl, resultUrl, signal);
  }
}
