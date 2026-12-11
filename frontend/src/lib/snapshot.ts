import type { AccountState, Payment } from "agentspend-off-chain";
import type { Backend } from "./backend";

export interface Snapshot {
  readAt: string;
  state: AccountState;
  payments: Payment[];
}

const isTag = (v: unknown): v is { $bigint: string } =>
  typeof v === "object" &&
  v !== null &&
  Object.keys(v).length === 1 &&
  typeof (v as { $bigint?: unknown }).$bigint === "string";

export function parseSnapshot(text: string): Snapshot {
  return JSON.parse(text, (_key, v: unknown) =>
    isTag(v) ? BigInt(v.$bigint) : v,
  ) as Snapshot;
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
        state: () => Promise.resolve(snapshot.state),
        history: () => Promise.resolve(snapshot.payments),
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
