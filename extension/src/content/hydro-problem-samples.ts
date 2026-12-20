import {
  limitHydroSamples,
  parseHydroStatementSamples,
  type HydroSample
} from "../sites/hydro-samples.js";

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_STATEMENT_BYTES = 4 * 1024 * 1024;
const TEXT_ENCODER = new TextEncoder();

interface Statement {
  readonly content: string;
  readonly html: boolean;
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function statementEntries(value: unknown[]): Statement[] {
  const translations = new Map<string, { html: boolean; parts: string[] }>();
  for (const entry of value) {
    if (
      !object(entry) ||
      typeof entry.name !== "string" ||
      typeof entry.lang !== "string" ||
      typeof entry.content !== "string"
    ) {
      throw new Error("Hydro returned a statement without readable content");
    }
    const html = /\.html?$/iu.test(entry.name);
    const key = `${entry.lang}\u0000${html}`;
    const translation = translations.get(key);
    if (translation) {
      translation.parts.push(entry.content);
    } else {
      translations.set(key, { html, parts: [entry.content] });
    }
  }
  return [...translations.values()].map(({ html, parts }) => ({
    content: parts.join("\n\n"), html
  }));
}

function readStatements(payload: unknown): Statement[] {
  if (!object(payload) || !object(payload.pdoc)) {
    throw new Error("Hydro returned an invalid problem response");
  }
  if (payload.statements !== undefined) {
    if (!Array.isArray(payload.statements)) {
      throw new Error("Hydro returned invalid statements");
    }
    if (payload.statements.length) return statementEntries(payload.statements);
  }
  const content = payload.pdoc.content;
  if (typeof content !== "string" || !content.trim()) {
    throw new Error("Hydro returned no problem statement");
  }
  const html = payload.pdoc.html === true;
  let localized: unknown;
  try {
    localized = JSON.parse(content);
  } catch {
    return [{ content, html }];
  }
  if (Array.isArray(localized)) {
    if (!localized.length) throw new Error("Hydro returned no problem statement");
    return statementEntries(localized);
  }
  if (object(localized)) {
    const translations = Object.values(localized);
    if (!translations.length || translations.some((value) => typeof value !== "string")) {
      throw new Error("Hydro returned invalid localized statements");
    }
    return translations.map((value) => ({ content: value as string, html }));
  }
  return [{ content, html }];
}

async function readJson(response: Response, signal: AbortSignal): Promise<unknown> {
  const declared = response.headers.get("content-length");
  if (declared !== null && Number(declared) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new Error("Hydro problem response is too large");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Hydro returned an empty problem response");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks: string[] = [];
  let bytes = 0;
  const abort = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    for (;;) {
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error("Hydro problem response is too large");
      }
      chunks.push(decoder.decode(chunk.value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return JSON.parse(chunks.join("")) as unknown;
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    signal.removeEventListener("abort", abort);
    reader.releaseLock();
  }
}

/** Load only the current problem's authorized, same-origin JSON detail GET. */
export async function loadHydroProblemSamples(options: {
  url: URL;
  signal: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<HydroSample[]> {
  const url = new URL(options.url.href);
  const route = /^(\/(?:d\/[^/]+\/)?p\/[^/]+)(?:\/(?:submit|ide))?\/?$/u.exec(url.pathname);
  if (
    !route || !/^https?:$/u.test(url.protocol) || url.username || url.password
  ) {
    throw new Error("Not a supported Hydro problem URL");
  }
  url.pathname = route[1] ?? "";
  url.hash = "";
  options.signal.throwIfAborted();
  const response = await (options.fetchImpl ?? fetch)(url.href, {
    method: "GET",
    mode: "same-origin",
    credentials: "same-origin",
    redirect: "error",
    headers: { Accept: "application/json" },
    signal: options.signal
  });
  options.signal.throwIfAborted();
  if (
    response.redirected ||
    (response.url && new URL(response.url).href !== url.href)
  ) {
    throw new Error("Hydro redirected the problem request");
  }
  if (!response.ok) {
    throw new Error(`Hydro problem request failed (HTTP ${response.status})`);
  }
  const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim() ?? "";
  if (!/^application\/(?:[a-z\d.+-]+\+)?json$/iu.test(contentType)) {
    throw new Error("Hydro did not return a JSON problem response");
  }
  const statements = readStatements(await readJson(response, options.signal));
  let bytes = 0;
  for (const statement of statements) {
    bytes += TEXT_ENCODER.encode(statement.content).byteLength;
    if (bytes > MAX_STATEMENT_BYTES) {
      throw new Error("Hydro problem statement is too large");
    }
  }
  return limitHydroSamples(
    statements.map((statement) => parseHydroStatementSamples(statement.content, statement.html))
  );
}
