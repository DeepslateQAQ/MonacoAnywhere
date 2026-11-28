import { describe, expect, it } from "vitest";

import {
  CustomTestError,
  runAtCoderCustomTest,
  type CustomTestOptions
} from "../extension/src/content/atcoder-custom-test";

interface RecordedCall {
  readonly url: string;
  readonly method: string;
  readonly body: string;
  readonly contentType: string;
}

interface ResponseSpec {
  readonly status?: number;
  /** Body for the submit endpoint, which replies with plain text. */
  readonly text?: string;
  /** Body for the result endpoint, which replies with JSON. */
  readonly json?: unknown;
  readonly redirected?: boolean;
  readonly url?: string;
}

/**
 * Build the structural subset of `Response` the transport reads. Wrapping a
 * full `Response` cannot express redirects, and only these members are used.
 */
function respond(spec: ResponseSpec): Response {
  const status = spec.status ?? 200;
  return {
    status,
    ok: status >= 200 && status < 300,
    redirected: spec.redirected ?? false,
    url: spec.url ?? "https://atcoder.jp/contests/abc380/custom_test/submit/json",
    text: async () => spec.text ?? "",
    json: async () => spec.json
  } as unknown as Response;
}

interface ServerScript {
  readonly baseline: ResponseSpec;
  readonly submit: ResponseSpec;
  /** Poll responses in order; the final entry answers every later poll. */
  readonly polls: readonly ResponseSpec[];
}

function createServer(script: ServerScript) {
  const calls: RecordedCall[] = [];
  let pollIndex = 0;
  const fetchImpl = async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body =
      init?.body instanceof URLSearchParams
        ? init.body.toString()
        : typeof init?.body === "string"
          ? init.body
          : "";
    const headers = new Headers(init?.headers);
    calls.push({
      url,
      method,
      body,
      contentType: headers.get("content-type") ?? ""
    });
    if (method === "POST") {
      return respond(script.submit);
    }
    if (calls.filter((call) => call.method === "GET").length === 1) {
      return respond(script.baseline);
    }
    const spec = script.polls[Math.min(pollIndex, script.polls.length - 1)];
    pollIndex += 1;
    return respond(spec ?? { json: {} });
  };
  return { calls, fetchImpl };
}

interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
  readonly sleeps: number[];
}

function createClock(): Clock {
  let value = 0;
  const sleeps: number[] = [];
  return {
    now: () => value,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      value += ms;
    },
    sleeps
  };
}

function options(
  server: { fetchImpl: typeof fetch },
  clock: Clock,
  overrides: Partial<CustomTestOptions> = {}
): CustomTestOptions {
  return {
    contest: "abc380",
    csrfToken: "token-value",
    languageId: "6017",
    source: "int main() { return 0; }",
    input: "1 2",
    fetchImpl: server.fetchImpl,
    sleep: clock.sleep,
    now: clock.now,
    ...overrides
  };
}

const RUNNING = { Interval: 1000, Result: { Id: 2, Status: 2 } };

describe("runAtCoderCustomTest", () => {
  it("submits the form, polls while running, and returns the process facts", async () => {
    const clock = createClock();
    const server = createServer({
      baseline: { json: { Result: { Id: 1, Status: 3 } } },
      submit: { text: "" },
      polls: [
        { json: RUNNING },
        {
          json: {
            Result: {
              Id: 2,
              Status: 3,
              ExitCode: 0,
              Error: "",
              TimeConsumption: "1 ms",
              MemoryConsumption: "3496 KiB"
            },
            Stdout: "3\n",
            Stderr: ""
          }
        }
      ]
    });

    const result = await runAtCoderCustomTest(options(server, clock));

    expect(result).toEqual({
      stdout: "3\n",
      stderr: "",
      exitCode: 0,
      time: "1 ms",
      memory: "3496 KiB",
      compileError: false,
      truncated: false
    });
    expect(clock.sleeps).toEqual([1000]);

    const post = server.calls.find((call) => call.method === "POST");
    if (!post) throw new Error("the transport never submitted the custom test");
    expect(post.url).toBe("/contests/abc380/custom_test/submit/json");
    expect(post.contentType).toBe(
      "application/x-www-form-urlencoded; charset=UTF-8"
    );
    const body = new URLSearchParams(post.body);
    expect(Object.fromEntries(body)).toEqual({
      csrf_token: "token-value",
      "data.LanguageId": "6017",
      sourceCode: "int main() { return 0; }",
      input: "1 2"
    });
    expect(server.calls[0]?.url).toBe(
      "/contests/abc380/custom_test/json?reload=true"
    );
  });

  it("ignores a result left by an earlier run", async () => {
    const clock = createClock();
    const server = createServer({
      baseline: { json: { Result: { Id: 5, Status: 3 }, Stdout: "stale\n" } },
      submit: { text: "" },
      polls: [
        { json: { Result: { Id: 5, Status: 3 }, Stdout: "stale\n" } },
        {
          json: {
            Result: { Id: 6, Status: 3, ExitCode: 0, Error: "" },
            Stdout: "fresh\n",
            Stderr: ""
          }
        }
      ]
    });

    const result = await runAtCoderCustomTest(options(server, clock));

    expect(result.stdout).toBe("fresh\n");
    expect(clock.sleeps).toEqual([300]);
  });

  it("reports a rejection with the server's reason", async () => {
    const clock = createClock();
    const server = createServer({
      baseline: { json: {} },
      submit: { text: "<b>bad</b>" },
      polls: []
    });

    const failure = await runAtCoderCustomTest(options(server, clock)).catch(
      (error: unknown) => error
    );

    expect(failure).toBeInstanceOf(CustomTestError);
    expect((failure as CustomTestError).kind).toBe("rejected");
    expect((failure as CustomTestError).detail).toBe("bad");
  });

  it("reports an expired session as an auth failure", async () => {
    const clock = createClock();
    const server = createServer({
      baseline: { json: {} },
      submit: {
        status: 200,
        redirected: true,
        url: "https://atcoder.jp/login?continue=%2Fcontests%2Fabc380"
      },
      polls: []
    });

    const failure = await runAtCoderCustomTest(options(server, clock)).catch(
      (error: unknown) => error
    );

    expect((failure as CustomTestError).kind).toBe("auth");
  });

  it("gives up when the run never finishes", async () => {
    const clock = createClock();
    const server = createServer({
      baseline: { json: {} },
      submit: { text: "" },
      polls: [{ json: { Interval: 1000, Result: { Id: 1, Status: 1 } } }]
    });

    const failure = await runAtCoderCustomTest(
      options(server, clock, { timeoutMs: 2_500 })
    ).catch((error: unknown) => error);

    expect((failure as CustomTestError).kind).toBe("timeout");
    expect(clock.sleeps.reduce((total, ms) => total + ms, 0)).toBe(2500);
  });

  it("exposes a compile error without a stdout comparison", async () => {
    const clock = createClock();
    const server = createServer({
      baseline: { json: {} },
      submit: { text: "" },
      polls: [
        {
          json: {
            Result: {
              Id: 9,
              Status: 3,
              ExitCode: -1,
              Error: "YWJj",
              TimeConsumption: "-",
              MemoryConsumption: "-"
            },
            Stdout: "",
            Stderr: "main.cpp:1:1: error: abc"
          }
        }
      ]
    });

    const result = await runAtCoderCustomTest(options(server, clock));

    expect(result.compileError).toBe(true);
    expect(result.exitCode).toBe(-1);
    expect(result.stderr).toBe("main.cpp:1:1: error: abc");
  });

  it("turns a transport failure into a network error", async () => {
    const clock = createClock();
    const failure = await runAtCoderCustomTest(
      options(
        {
          fetchImpl: async () => {
            throw new TypeError("Failed to fetch");
          }
        },
        clock
      )
    ).catch((error: unknown) => error);

    expect((failure as CustomTestError).kind).toBe("network");
    expect((failure as CustomTestError).detail).toBe("Failed to fetch");
  });
});
