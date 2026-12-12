import { resolve } from "node:path";
import { Worker } from "node:worker_threads";

import type { Reply, Request } from "./sim-worker.js";
import type { Service } from "./service.js";

export interface SimSession {
  service: Service;
  close(): void;
}

const METHODS = ["check", "accountState", "readInbox", "resolve", "payInvoices", "paymentHistory"] as const;
type Distribute<T> = T extends unknown ? Omit<T, "id"> : never;

/**
 * Runs the simulated chain in one worker thread, which owns the base chain and every session's copy.
 * The thread that calls this keeps HTTP and never waits on a payment: a session's service forwards each call.
 */
export function startSimHost(onLost: (e: Error) => void = () => undefined): {
  ready: Promise<void>;
  isReady(): boolean;
  open(o: { preflight: boolean; jailbroken?: boolean }): Promise<SimSession>;
  stop(): Promise<void>;
  /** Ends the worker as a crash would, so onLost runs. For tests. */
  crash(): Promise<void>;
} {
  const ts = import.meta.url.endsWith(".ts");
  const worker = new Worker(new URL(`./sim-worker.${ts ? "ts" : "js"}`, import.meta.url), {
    // Source runs through tsx. A compiled build needs nothing.
    execArgv: ts ? ["--import", "tsx"] : [],
    ...(ts ? { cwd: resolve(import.meta.dirname, "..") } : {}),
  });
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  let id = 0;
  let isReady = false;
  let failure: Error | undefined;
  let stopping = false;
  let onReady: () => void = () => undefined;
  let onFail: (e: Error) => void = () => undefined;
  const ready = new Promise<void>((res, rej) => {
    onReady = res;
    onFail = rej;
  });
  ready.catch(() => undefined);

  const fail = (e: Error): void => {
    const first = failure === undefined;
    failure ??= e;
    onFail(failure);
    // A worker that dies after boot leaves a server that answers but cannot open a session: the caller restarts the process.
    if (first && isReady && !stopping) onLost(failure);
    for (const p of pending.values()) p.reject(failure);
    pending.clear();
  };
  worker.on("message", (m: Reply) => {
    if ("ready" in m) {
      isReady = true;
      onReady();
    } else if ("fatal" in m) fail(new Error(m.fatal));
    else {
      const p = pending.get(m.id);
      pending.delete(m.id);
      if (m.ok) p?.resolve(m.value);
      else p?.reject(new Error(m.error));
    }
  });
  worker.on("error", (e: unknown) => { fail(e instanceof Error ? e : new Error(String(e))); });
  worker.on("exit", () => { fail(new Error("the simulated chain worker stopped")); });

  const send = (req: Distribute<Request>): Promise<unknown> =>
    failure
      ? Promise.reject(failure)
      : new Promise((res, rej) => {
          id += 1;
          pending.set(id, { resolve: res, reject: rej });
          worker.postMessage({ ...req, id });
        });

  return {
    ready,
    isReady: () => isReady,
    async open(o) {
      await ready;
      const { session, preflight } = (await send({ op: "open", preflight: o.preflight, jailbroken: o.jailbroken === true })) as { session: number; preflight: boolean };
      const service = { preflight } as Record<string, unknown>;
      for (const method of METHODS) service[method] = (...args: unknown[]) => send({ op: "call", session, method, args });
      return {
        service: service as unknown as Service,
        close: () => { void send({ op: "close", session }).catch(() => undefined); },
      };
    },
    async stop() {
      stopping = true;
      await worker.terminate();
    },
    async crash() {
      await worker.terminate();
    },
  };
}
