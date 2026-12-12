import type { AccountState, Payment } from "agentspend-off-chain";
import { type Attempt, toAttempt, type WireAttempt } from "./attempts";
import type { Backend } from "./backend";

export interface Snapshot {
  readAt: string;
  state: AccountState;
  payments: Payment[];
  /** Absent in a snapshot written before attempts were carried. */
  attempts?: Attempt[];
}

const isTag = (v: unknown): v is { $bigint: string } =>
  typeof v === "object" &&
  v !== null &&
  Object.keys(v).length === 1 &&
  typeof (v as { $bigint?: unknown }).$bigint === "string";

export function parseSnapshot(text: string): Snapshot {
  const snapshot = JSON.parse(text, (_key, v: unknown) =>
    isTag(v) ? BigInt(v.$bigint) : v,
  ) as Omit<Snapshot, "attempts"> & { attempts?: WireAttempt[] };
  const { attempts, ...rest } = snapshot;
  return attempts === undefined
    ? rest
    : { ...rest, attempts: attempts.map(toAttempt) };
}

/** The snapshot the site was built with, or undefined when the build made none. */
export async function fetchSnapshot(
  url: string,
): Promise<Snapshot | undefined> {
  try {
    const res = await fetch(url);
    return res.ok ? parseSnapshot(await res.text()) : undefined;
  } catch {
    return undefined;
  }
}

export function utcTime(iso: string): string {
  return `${iso.slice(0, 16).replace("T", " ")} UTC`;
}

const READ_ONLY = "This view is read-only";

export function createSnapshotBackend(snapshot: Snapshot): Backend {
  const refuse = () => Promise.reject(new Error(READ_ONLY));
  const seed = snapshot.state.ref;
  // A chain holds only keys, so the snapshot's suppliers get a plain label.
  const state: AccountState = {
    ...snapshot.state,
    suppliers: snapshot.state.suppliers.map((s, i) => ({
      ...s,
      name:
        s.name ??
        (snapshot.state.suppliers.length === 1
          ? "Preprod supplier"
          : `Preprod supplier ${(i + 1).toString()}`),
    })),
  };
  return {
    mode: "live",
    readOnly: true,
    readAt: snapshot.readAt,
    seed,
    open: refuse,
    deploy: refuse,
    load: (ref) => {
      if (ref.walletTokenName !== seed.walletTokenName)
        throw new Error("This view holds only the committed account");
      return {
        state: () => Promise.resolve(state),
        history: () => Promise.resolve(snapshot.payments),
        attempts: () => Promise.resolve(snapshot.attempts ?? []),
        check: refuse,
        fund: refuse,
        setSuppliers: refuse,
        freeze: refuse,
        unfreeze: refuse,
        pay: refuse,
      };
    },
  };
}
