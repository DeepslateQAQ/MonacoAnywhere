/*
 * Hydro pretest transport.
 *
 * Hydro's IDE runs a self-test through the site's own entry:
 *
 *   POST <postSubmitUrl>  { lang, code, input: [stdin], pretest: true }
 *                         -> { rid }
 *   WS   <ws_prefix + pretestConnUrl>   (e.g. /record-conn?pretest=1&...)
 *                         -> { rdoc } snapshots of that record
 *
 * The result only travels on that socket: the record page is an HTML render
 * with no JSON branch, and the list projection omits the judged payload. The
 * judged snapshot carries `status`, `time` (ms), `memory` (KiB),
 * `compilerTexts`, and for a run judge one case whose `message` is
 * "ExitCode: N" followed by the program output (stdout and stderr merged).
 *
 * The socket is opened before the submit so a fast judge cannot finish before
 * the subscription exists, and it is closed on every exit path.
 */

import { isRecord } from "../lsp/json.js";
import type { SiteSelfTestResult } from "../shared/site-protocol.js";

export type HydroPretestFailureKind =
  | "auth"
  | "rejected"
  | "timeout"
  | "network"
  | "unsupported";

export class HydroPretestError extends Error {
  readonly kind: HydroPretestFailureKind;
  readonly detail?: string;

  constructor(kind: HydroPretestFailureKind, detail?: string) {
    super(detail === undefined ? kind : `${kind}: ${detail}`);
    this.name = "HydroPretestError";
    this.kind = kind;
    if (detail !== undefined) {
      this.detail = detail;
    }
  }
}

export interface HydroPretestOptions {
  /** Submit URL taken from the page (absolute). */
  readonly submitUrl: string;
  /** Absolute ws(s) URL that pushes the record snapshots. */
  readonly connUrl: string;
  readonly languageId: string;
  readonly source: string;
  readonly input: string;
  readonly signal?: AbortSignal;
  readonly fetchImpl?: typeof fetch;
  readonly socketFactory?: (url: string) => WebSocket;
  /** Whole budget for submit + judging. Defaults to 60 s. */
  readonly timeoutMs?: number;
}

/* Hydro STATUS values (packages/common/status.ts). */
const STATUS_TIME_LIMIT_EXCEEDED = 3;
const STATUS_MEMORY_LIMIT_EXCEEDED = 4;
const STATUS_OUTPUT_LIMIT_EXCEEDED = 5;
const STATUS_COMPILE_ERROR = 7;
const PENDING_STATUSES: ReadonlySet<number> = new Set([0, 20, 21, 22]);

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_DETAIL_LENGTH = 500;
const EXIT_CODE_LINE = /^ExitCode:\s*(-?\d+)[^\n]*\n?/u;

interface HydroRecord {
  readonly id: string;
  readonly status: number;
  readonly time: number;
  readonly memory: number;
  readonly compilerTexts: readonly string[];
  readonly message: string;
}

function asFailure(error: unknown): HydroPretestError {
  if (error instanceof HydroPretestError) {
    return error;
  }
  if (error instanceof Error && error.name === "AbortError") {
    return new HydroPretestError("timeout");
  }
  const message = error instanceof Error ? error.message : String(error);
  return new HydroPretestError("network", message.slice(0, MAX_DETAIL_LENGTH));
}

function plainText(value: string): string {
  return value
    .replace(/<[^>]*>/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, MAX_DETAIL_LENGTH);
}

function readRecord(value: unknown): HydroRecord | null {
  if (!isRecord(value)) return null;
  const id = typeof value._id === "string" ? value._id : "";
  if (!id) return null;
  const status = typeof value.status === "number" ? value.status : 0;
  const time = typeof value.time === "number" ? value.time : 0;
  const memory = typeof value.memory === "number" ? value.memory : 0;
  const compilerTexts = Array.isArray(value.compilerTexts)
    ? value.compilerTexts.filter((entry): entry is string => typeof entry === "string")
    : [];
  const firstCase = Array.isArray(value.testCases)
    ? (value.testCases[0] as unknown)
    : null;
  const message =
    isRecord(firstCase) && typeof firstCase.message === "string"
      ? firstCase.message
      : "";
  return { id, status, time, memory, compilerTexts, message };
}

/** Map the judged record onto the extension's site-agnostic result shape. */
export function mapHydroRecord(record: HydroRecord): SiteSelfTestResult {
  const exit = EXIT_CODE_LINE.exec(record.message);
  const stdout = record.message.replace(EXIT_CODE_LINE, "");
  const limitExceeded =
    record.status === STATUS_TIME_LIMIT_EXCEEDED ||
    record.status === STATUS_MEMORY_LIMIT_EXCEEDED ||
    record.status === STATUS_OUTPUT_LIMIT_EXCEEDED;
  const exitCode = exit
    ? Number(exit[1])
    : record.status === 6
      ? 1
      : 0;
  return {
    stdout,
    stderr: record.compilerTexts.join("\n"),
    exitCode,
    // The panel's verdict logic reports a limit as TLE when time reads "> …".
    time: limitExceeded
      ? `> ${record.time} ms`
      : `${record.time} ms`,
    memory: `${record.memory} KiB`,
    compileError: record.status === STATUS_COMPILE_ERROR,
    truncated: false
  };
}

interface OpenSocket {
  readonly socket: WebSocket;
  readonly opened: Promise<void>;
  close(): void;
}

function openSocket(
  factory: (url: string) => WebSocket,
  url: string,
  signal: AbortSignal | undefined
): OpenSocket {
  const socket = factory(url);
  const opened = Promise.withResolvers<void>();
  if (signal?.aborted) {
    // addEventListener never replays a past abort, so settle it here.
    opened.reject(new HydroPretestError("timeout"));
  }
  const onAbort = (): void => {
    opened.reject(new HydroPretestError("timeout"));
  };
  socket.addEventListener("open", () => {
    signal?.removeEventListener("abort", onAbort);
    opened.resolve();
  });
  socket.addEventListener("error", () => {
    signal?.removeEventListener("abort", onAbort);
    opened.reject(new HydroPretestError("network", "WebSocket error"));
  });
  signal?.addEventListener("abort", onAbort, { once: true });
  // A socket handed over already open (tests, or a pre-connected pair) must not
  // wait for an "open" event that has already fired.
  if (socket.readyState === 1) {
    signal?.removeEventListener("abort", onAbort);
    opened.resolve();
  }
  return {
    socket,
    opened: opened.promise,
    close: () => {
      signal?.removeEventListener("abort", onAbort);
      try {
        socket.close();
      } catch {
        // Closing an already-closed socket is not an error worth surfacing.
      }
    }
  };
}

async function submitPretest(
  options: HydroPretestOptions,
  fetchImpl: typeof fetch
): Promise<string> {
  let response: Response;
  try {
    response = await fetchImpl(options.submitUrl, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify({
        lang: options.languageId,
        code: options.source,
        input: [options.input],
        pretest: true
      }),
      ...(options.signal ? { signal: options.signal } : {})
    });
  } catch (error) {
    throw asFailure(error);
  }
  const landedOnLogin =
    response.redirected && new URL(response.url).pathname.startsWith("/login");
  if (response.status === 401 || landedOnLogin) {
    throw new HydroPretestError("auth");
  }
  if (!response.ok) {
    throw new HydroPretestError("rejected", `HTTP ${response.status}`);
  }
  let text = "";
  try {
    text = await response.text();
  } catch (error) {
    throw asFailure(error);
  }
  let payload: unknown = null;
  try {
    payload = JSON.parse(text) as unknown;
  } catch {
    throw new HydroPretestError("rejected", plainText(text));
  }
  const rid = isRecord(payload) && typeof payload.rid === "string" ? payload.rid : "";
  if (!rid || rid.length > 64) {
    throw new HydroPretestError("rejected", plainText(text));
  }
  return rid;
}

interface RecordStream {
  /** First judged snapshot for that id, buffered or awaited. */
  waitFor(rid: string, signal: AbortSignal | undefined): Promise<HydroRecord>;
  close(): void;
}

/**
 * Subscribe immediately after the socket opens and buffer every judged record.
 *
 * A fast judge can finish before the submit answer arrives; listening only
 * after the POST would miss that snapshot and wait for a second push that may
 * never come.
 */
function recordStream(socket: WebSocket): RecordStream {
  interface Waiter {
    readonly resolve: (record: HydroRecord) => void;
    readonly reject: (error: Error) => void;
  }
  const finished = new Map<string, HydroRecord>();
  const waiting = new Map<string, Waiter>();
  let failure: HydroPretestError | null = null;

  const onMessage = (event: MessageEvent): void => {
    let payload: unknown = null;
    try {
      payload = JSON.parse(String(event.data)) as unknown;
    } catch {
      return;
    }
    if (!isRecord(payload)) return;
    const record = readRecord(payload.rdoc);
    if (!record || PENDING_STATUSES.has(record.status)) return;
    const waiter = waiting.get(record.id);
    if (waiter) {
      waiting.delete(record.id);
      waiter.resolve(record);
      return;
    }
    finished.set(record.id, record);
  };
  const onClose = (): void => {
    failure = new HydroPretestError("network", "WebSocket closed");
    for (const waiter of waiting.values()) waiter.reject(failure);
    waiting.clear();
  };
  socket.addEventListener("message", onMessage);
  socket.addEventListener("close", onClose);

  return {
    close(): void {
      socket.removeEventListener("message", onMessage);
      socket.removeEventListener("close", onClose);
    },
    waitFor(rid: string, signal: AbortSignal | undefined): Promise<HydroRecord> {
      const buffered = finished.get(rid);
      if (buffered) return Promise.resolve(buffered);
      if (failure) return Promise.reject(failure);
      // The budget may already be spent (or the caller may have aborted) while
      // the submit was in flight; do not wait for an event that already ran.
      if (signal?.aborted) {
        return Promise.reject(new HydroPretestError("timeout"));
      }
      return new Promise<HydroRecord>((resolve, reject) => {
        const onAbort = (): void => {
          waiting.delete(rid);
          reject(new HydroPretestError("timeout"));
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        waiting.set(rid, {
          resolve: (record) => {
            signal?.removeEventListener("abort", onAbort);
            resolve(record);
          },
          reject: (error) => {
            signal?.removeEventListener("abort", onAbort);
            reject(error);
          }
        });
      });
    }
  };
}

export async function runHydroPretest(
  options: HydroPretestOptions
): Promise<SiteSelfTestResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const socketFactory =
    options.socketFactory ?? ((url: string) => new WebSocket(url));
  const budget = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const forwardAbort = (): void => controller.abort();
  if (options.signal?.aborted) {
    controller.abort();
  } else {
    options.signal?.addEventListener("abort", forwardAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), budget);
  const scoped: HydroPretestOptions = { ...options, signal: controller.signal };
  let connection: OpenSocket | null = null;
  let records: RecordStream | null = null;
  try {
    connection = openSocket(socketFactory, options.connUrl, controller.signal);
    await connection.opened;
    // Subscribe before the submit so a fast judge cannot outrun us.
    records = recordStream(connection.socket);
    const rid = await submitPretest(scoped, fetchImpl);
    const record = await records.waitFor(rid, controller.signal);
    return mapHydroRecord(record);
  } catch (error) {
    throw asFailure(error);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", forwardAbort);
    records?.close();
    connection?.close();
  }
}
