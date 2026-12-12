import type { CheckReason, Hex } from "agentspend-off-chain";

export interface Attempt {
  id: string;
  time: number;
  supplier: Hex;
  nonce: bigint;
  amount: bigint;
  unit: string;
  reasons: CheckReason[];
  /** The refused transaction, when it is on chain. */
  txHash?: Hex;
}

export interface WireAttempt {
  id: string;
  time: number;
  supplier: Hex;
  nonce: string;
  amount: string;
  unit: string;
  reasons: CheckReason[];
  txHash?: Hex;
}

/** An attempt as the log and the snapshot carry it, with the bigints as text. */
export const toAttempt = (a: WireAttempt): Attempt => ({
  ...a,
  nonce: BigInt(a.nonce),
  amount: BigInt(a.amount),
});

export async function fetchAttempts(url: string): Promise<Attempt[]> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Attempt log answered ${res.status.toString()}`);
  const wire = (await res.json()) as WireAttempt[];
  return wire.map(toAttempt);
}
