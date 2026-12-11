import type { CheckReason, Hex } from "agentspend-off-chain";

export interface Attempt {
  id: string;
  time: number;
  supplier: Hex;
  nonce: bigint;
  amount: bigint;
  unit: string;
  reasons: CheckReason[];
}

interface WireAttempt {
  id: string;
  time: number;
  supplier: Hex;
  nonce: string;
  amount: string;
  unit: string;
  reasons: CheckReason[];
}

export async function fetchAttempts(url: string): Promise<Attempt[]> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Attempt log answered ${res.status.toString()}`);
  const wire = (await res.json()) as WireAttempt[];
  return wire.map((a) => ({
    ...a,
    nonce: BigInt(a.nonce),
    amount: BigInt(a.amount),
  }));
}
