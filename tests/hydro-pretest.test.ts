import { describe, expect, it, vi } from "vitest";

import {
  HydroPretestError,
  mapHydroRecord,
  runHydroPretest,
  type HydroPretestOptions
} from "../extension/src/content/hydro-pretest";

interface RecordedCall {
  readonly url: string;
  readonly method: string;
  readonly body: string;
  readonly contentType: string;
  readonly accept: string;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return {
    status,
    ok: status >= 200 && status < 300,
    redirected: false,
    url: "https://hydro.example.com/d/demo/p/2314/submit",
    headers: new Headers({ "content-type": "application/json" }),
    text: async () => JSON.stringify(payload)
  } as unknown as Response;
}

class FakeSocket {
  static last: FakeSocket | null = null;
  readonly url: string;
  readonly listeners = new Map<string, ((event: unknown) => void)[]>();
  readonly messageReady: Promise<void>;
  readyState = 1;
  closed = false;
  private releaseMessage: () => void = () => undefined;

  constructor(url: string) {
    this.url = url;
    this.messageReady = new Promise<void>((resolve) => {
      this.releaseMessage = resolve;
    });
    FakeSocket.last = this;
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
    if (type === "message") this.releaseMessage();
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    const list = this.listeners.get(type);
    if (!list) return;
    this.listeners.set(
      type,
      list.filter((entry) => entry !== listener)
    );
  }

  send(): void {
    // The transport never sends on this socket.
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.emit("close");
  }

  emit(type: string, event: unknown = {}): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) {
      listener(event);
    }
  }

  push(payload: unknown): void {
    this.emit("message", { data: JSON.stringify(payload) });
  }
}

interface Setup {
  readonly calls: RecordedCall[];
  readonly posted: Promise<void>;
  /** Let a held submit answer through. */
  releasePost(): void;
  readonly options: HydroPretestOptions;
  socket(): FakeSocket;
}

function setup(
  submit: unknown = { rid: "rid-1" },
  config: { readonly holdPost?: boolean } = {}
): Setup {
  const calls: RecordedCall[] = [];
  let releasePost: () => void = () => undefined;
  const posted = new Promise<void>((resolve) => {
    releasePost = resolve;
  });
  let releaseGate: () => void = () => undefined;
  const gate = config.holdPost
    ? new Promise<void>((resolve) => {
        releaseGate = resolve;
      })
    : Promise.resolve();
  const fetchImpl = async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const headers = new Headers(init?.headers);
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? init.body : "",
      contentType: headers.get("content-type") ?? "",
      accept: headers.get("accept") ?? ""
    });
    releasePost();
    await gate;
    return jsonResponse(submit);
  };
  FakeSocket.last = null;
  const options: HydroPretestOptions = {
    submitUrl: "https://hydro.example.com/d/demo/p/2314/submit",
    connUrl: "wss://hydro.example.com/record-conn?pretest=1&pid=2314",
    languageId: "cc.cc17o2",
    source: "int main() {}",
    input: "1 2",
    fetchImpl: fetchImpl as unknown as typeof fetch,
    socketFactory: (url) => new FakeSocket(url) as unknown as WebSocket
  };
  return {
    calls,
    posted,
    releasePost: () => releaseGate(),
    options,
    socket: () => {
      if (!FakeSocket.last) throw new Error("socket not opened");
      return FakeSocket.last;
    }
  };
}

function recordFrom(
  status: number,
  message = "",
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    _id: "rid-1",
    status,
    time: 9,
    memory: 2048,
    compilerTexts: [],
    testCases: message.length > 0 ? [{ status, message }] : [],
    ...extra
  };
}

/**
 * Start a run. The socket is created before the submit, so callers can wait for
 * the transport to attach its record listener before pushing a snapshot.
 */
function start(
  ctx: Setup,
  overrides: Partial<HydroPretestOptions> = {}
): { pending: Promise<unknown>; socket: FakeSocket } {
  const pending = runHydroPretest({ ...ctx.options, ...overrides });
  return { pending, socket: ctx.socket() };
}

/** Wait until the transport is listening for its record. */
async function listening(ctx: Setup, socket: FakeSocket): Promise<void> {
  await ctx.posted;
  await socket.messageReady;
}

describe("runHydroPretest", () => {
  it("submits the page's contract and maps the judged snapshot", async () => {
    const ctx = setup();
    const { pending, socket } = start(ctx);
    await listening(ctx, socket);
    expect(socket.url).toBe(ctx.options.connUrl);
    expect(ctx.calls).toHaveLength(1);
    const call = ctx.calls[0]!;
    expect(call.method).toBe("POST");
    expect(call.url).toBe("https://hydro.example.com/d/demo/p/2314/submit");
    expect(call.contentType).toBe("application/json");
    expect(call.accept).toBe("application/json");
    expect(JSON.parse(call.body)).toEqual({
      lang: "cc.cc17o2",
      code: "int main() {}",
      input: ["1 2"],
      pretest: true
    });

    // Other records, non-final snapshots and template pushes are ignored.
    socket.push({ rdoc: recordFrom(1, "ExitCode: 0\n7\n", { _id: "other" }) });
    socket.push({ rdoc: recordFrom(21) });
    socket.push({ html: "<tr/>" });
    socket.push({ rdoc: recordFrom(1, "ExitCode: 0\n3\n") });

    await expect(pending).resolves.toEqual({
      stdout: "3\n",
      stderr: "",
      exitCode: 0,
      time: "9 ms",
      memory: "2048 KiB",
      compileError: false,
      truncated: false
    });
    expect(socket.closed).toBe(true);
  });

  it("keeps a record judged before the submit answer arrives", async () => {
    const ctx = setup(undefined, { holdPost: true });
    const { pending, socket } = start(ctx);
    // Subscribed as soon as the socket opened, before the POST resolved.
    await socket.messageReady;
    socket.push({ rdoc: recordFrom(1, "ExitCode: 0\n3\n") });
    ctx.releasePost();
    await expect(pending).resolves.toMatchObject({ stdout: "3\n" });
  });

  it("parses the exit code out of a runtime-error case", async () => {
    const ctx = setup();
    const { pending, socket } = start(ctx);
    await listening(ctx, socket);
    socket.push({ rdoc: recordFrom(6, "ExitCode: 3\nout\n\nerr\n") });
    await expect(pending).resolves.toMatchObject({
      stdout: "out\n\nerr\n",
      exitCode: 3,
      compileError: false
    });
  });

  it("keeps the compiler log of a failed compilation", async () => {
    const ctx = setup();
    const { pending, socket } = start(ctx);
    await listening(ctx, socket);
    socket.push({
      rdoc: recordFrom(7, "", {
        time: 0,
        memory: 0,
        compilerTexts: ["foo.cc:1:13: error: nope"]
      })
    });
    await expect(pending).resolves.toMatchObject({
      stdout: "",
      stderr: "foo.cc:1:13: error: nope",
      compileError: true
    });
  });

  it("reports a limit as an exceeded time", async () => {
    const ctx = setup();
    const { pending, socket } = start(ctx);
    await listening(ctx, socket);
    socket.push({ rdoc: recordFrom(3, "", { time: 1000 }) });
    await expect(pending).resolves.toMatchObject({ time: "> 1000 ms" });
  });

  it("rejects when the submit returns no record id", async () => {
    const ctx = setup({ url: "/d/demo/record/1" });
    const { pending } = start(ctx);
    await expect(pending).rejects.toMatchObject({ kind: "rejected" });
  });

  it("reports auth when the submit lands on the login page", async () => {
    const ctx = setup();
    const fetchImpl = async () =>
      ({
        status: 200,
        ok: true,
        redirected: true,
        url: "https://hydro.example.com/login",
        headers: new Headers(),
        text: async () => "<html/>"
      }) as unknown as Response;
    const { pending } = start(ctx, {
      fetchImpl: fetchImpl as unknown as typeof fetch
    });
    await expect(pending).rejects.toMatchObject({ kind: "auth" });
  });

  it("times out when the record never reaches a judged state", async () => {
    vi.useFakeTimers();
    try {
      const ctx = setup();
      const { pending, socket } = start(ctx, { timeoutMs: 25 });
      await listening(ctx, socket);
      socket.push({ rdoc: recordFrom(21) });
      vi.advanceTimersByTime(25);
      await expect(pending).rejects.toBeInstanceOf(HydroPretestError);
      await expect(pending).rejects.toMatchObject({ kind: "timeout" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports a closed socket as a network failure", async () => {
    const ctx = setup();
    const { pending, socket } = start(ctx);
    await listening(ctx, socket);
    socket.emit("close");
    await expect(pending).rejects.toMatchObject({ kind: "network" });
  });

  it("respects an abort signal", async () => {
    const ctx = setup();
    const controller = new AbortController();
    const { pending, socket } = start(ctx, { signal: controller.signal });
    await listening(ctx, socket);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ kind: "timeout" });
  });
});

describe("mapHydroRecord", () => {
  it("defaults an empty message to no output", () => {
    expect(
      mapHydroRecord({
        id: "rid",
        status: 1,
        time: 0,
        memory: 512,
        compilerTexts: [],
        message: ""
      })
    ).toMatchObject({
      stdout: "",
      exitCode: 0,
      time: "0 ms",
      memory: "512 KiB"
    });
  });
});
