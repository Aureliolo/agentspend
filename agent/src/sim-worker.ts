import { parentPort } from "node:worker_threads";

import { prepareSimulated } from "./sim.js";

/** Messages the host sends. Each carries an id the reply repeats. */
export type Request =
  | { id: number; op: "open"; preflight: boolean; jailbroken: boolean }
  | { id: number; op: "call"; session: number; method: string; args: unknown[] }
  | { id: number; op: "close"; session: number };

export type Reply = { ready: true } | { fatal: string } | { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };

const port = parentPort;
if (!port) throw new Error("sim-worker runs only as a worker thread");
const post = (r: Reply): void => {
  port.postMessage(r);
};
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

type Opened = Awaited<ReturnType<Awaited<ReturnType<typeof prepareSimulated>>["open"]>>;
const sessions = new Map<number, Opened>();
let next = 0;

const base = prepareSimulated();
base.then(() => { post({ ready: true }); }, (e: unknown) => { post({ fatal: message(e) }); });

port.on("message", (req: Request) => {
  void (async () => {
    try {
      if (req.op === "open") {
        const s = await (await base).open({ preflight: req.preflight, jailbroken: req.jailbroken });
        next += 1;
        sessions.set(next, s);
        post({ id: req.id, ok: true, value: { session: next, preflight: s.service.preflight } });
      } else if (req.op === "close") {
        sessions.get(req.session)?.close();
        sessions.delete(req.session);
        post({ id: req.id, ok: true, value: undefined });
      } else {
        const service = sessions.get(req.session)?.service as Record<string, unknown> | undefined;
        const fn = service?.[req.method];
        if (typeof fn !== "function") throw new Error(`no such session or method: ${req.method}`);
        post({ id: req.id, ok: true, value: await (fn as (...a: unknown[]) => Promise<unknown>).apply(service, req.args) });
      }
    } catch (e) {
      post({ id: req.id, ok: false, error: message(e) });
    }
  })();
});
