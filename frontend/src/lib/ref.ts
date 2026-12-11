import type { AccountRef } from "agentspend-off-chain";

const isHex = (v: unknown, length?: number): v is string =>
  typeof v === "string" &&
  /^[0-9a-f]*$/.test(v) &&
  (length === undefined || v.length === length);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Reads an account file, the same JSON the command line saves, and names the first thing wrong with it. */
export function parseAccountRef(text: string): AccountRef {
  const raw: unknown = JSON.parse(text);
  if (!isRecord(raw)) throw new Error("it is not a JSON object");
  const need = (name: string, ok: boolean) => {
    if (!ok) throw new Error(`${name} is missing or malformed`);
  };
  need("network", typeof raw.network === "string");
  need("walletScriptHash", isHex(raw.walletScriptHash, 56));
  need("walletTokenName", isHex(raw.walletTokenName));
  need("walletAddress", typeof raw.walletAddress === "string");
  need("mandateScriptHash", isHex(raw.mandateScriptHash, 56));
  need("owner", isHex(raw.owner, 56));
  need("agent", isHex(raw.agent, 56));
  need("scripts", isRecord(raw.scripts));
  need("refScripts", isRecord(raw.refScripts));
  need("settings", isRecord(raw.settings));
  need("freezeSettings", isRecord(raw.freezeSettings));
  need("caps", isRecord(raw.caps));
  return raw as unknown as AccountRef;
}

export const SCRIPT_NAMES = [
  "wallet",
  "mandate",
  "periodLimit",
  "feeCap",
  "assetAllow",
] as const;

export const SCRIPT_LABELS: Record<(typeof SCRIPT_NAMES)[number], string> = {
  wallet: "Smart wallet",
  mandate: "Invoice mandate",
  periodLimit: "Period spending cap",
  feeCap: "Fee cap",
  assetAllow: "Allowed assets",
};

export function missingScripts(ref: AccountRef): string[] {
  return SCRIPT_NAMES.filter((n) => ref.refScripts[n] === undefined);
}
