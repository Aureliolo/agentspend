// Reads the committed preprod account through keyless Koios and writes the snapshot
// that the dashboard's read-only view loads. Run it after the off-chain package is built.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { AgentSpend } from "agentspend-off-chain";
import { createProvider, withoutScripts } from "agentspend-off-chain/node";

const here = (path) => new URL(path, import.meta.url);
const ref = JSON.parse(
  readFileSync(here("../../deployments/preprod/agentspend-live.json"), "utf-8"),
);
const account = AgentSpend.load(
  ref,
  createProvider({ kind: "koios", network: "preprod" }),
);
const state = withoutScripts(await account.state());
const payments = await account.history();

const recorded = JSON.parse(
  readFileSync(
    here("../../deployments/preprod/agentspend-live-attempts.json"),
    "utf-8",
  ),
);
const attempts = recorded.attempts.map((a) => ({
  id: a.hash,
  txHash: a.hash,
  time: Date.parse(a.time),
  supplier: a.supplier,
  nonce: a.nonce,
  amount: a.amount,
  unit: a.unit,
  reasons: a.reasons,
}));

// JSON has no bigint, so each one is tagged for the dashboard to restore.
const tag = (_key, value) =>
  typeof value === "bigint" ? { $bigint: value.toString() } : value;
mkdirSync(here("../public/"), { recursive: true });
writeFileSync(
  here("../public/live-snapshot.json"),
  JSON.stringify(
    { readAt: new Date().toISOString(), state, payments, attempts },
    tag,
  ),
);
console.log(
  `Snapshot written: ${payments.length.toString()} payments, ${attempts.length.toString()} refused attempts.`,
);
