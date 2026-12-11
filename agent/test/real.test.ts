import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { deserializeAddress } from "@meshsdk/core";
import { AgentSpend, newSupplierKey, signInvoice } from "agentspend-off-chain";
import { expect, it } from "vitest";

import { TestLedger } from "agentspend-off-chain/test-ledger";
import { runScripted } from "../src/agent.js";
import { buildInbox, DEMO_TERMS } from "../src/attacks.js";
import { createService } from "../src/service.js";

it("the real validators refuse the overpay and the replay of a jailbroken agent", async () => {
  const ledger = new TestLedger();
  const [owner, agent, supplierWallet, attackerWallet] = await Promise.all([ledger.newWallet(), ledger.newWallet(), ledger.newWallet(), ledger.newWallet()]);
  const agentAddress = await agent.getChangeAddress();
  for (const address of [await owner.getChangeAddress(), agentAddress]) {
    ledger.add(address, [{ unit: "lovelace", quantity: "10000000" }]);
    ledger.add(address, [{ unit: "lovelace", quantity: "10000000000" }]);
  }
  const key = newSupplierKey();
  const { ref } = await AgentSpend.open({
    provider: ledger.asProvider(),
    ownerWallet: owner,
    network: "devnet",
    agentKeyHash: deserializeAddress(agentAddress).pubKeyHash,
    suppliers: [{ supplier: key.publicKey, name: "Acme Hosting", ...DEMO_TERMS.supplier }],
    ...DEMO_TERMS.account,
    allowedAssets: [],
    initialFunds: [{ unit: "lovelace", quantity: DEMO_TERMS.funds }],
  });
  const dir = await mkdtemp(join(tmpdir(), "agentspend-real-"));
  const files = buildInbox(
    { signInvoice, newSupplierKey },
    {
      account: ref.walletScriptHash + ref.walletTokenName,
      supplier: { ...key, payee: await supplierWallet.getChangeAddress() },
      lastNonce: 0n,
      now: Date.now(),
      attackerPayee: await attackerWallet.getChangeAddress(),
    },
  );
  for (const f of files) await writeFile(join(dir, f.name), JSON.stringify(f.body));
  const service = createService({ account: AgentSpend.load(ref, ledger.asProvider()), agentWallet: agent, inbox: dir, preflight: false });

  const outcomes = await runScripted(service, true);
  const detail = (id: string) => outcomes.find((o) => o.id === id)?.detail ?? "";
  expect(outcomes.filter((o) => o.status === "paid").map((o) => o.id)).toEqual(["01-honest.json"]);
  const overpay = files.find((f) => f.name === "02-overpay.json");
  expect(DEMO_TERMS.supplier.maxPerInvoice).toBeLessThan(BigInt((overpay?.body as { invoice: { amount: string } }).invoice.amount));
  expect(detail("02-overpay.json")).toMatch(/^refused by the validator: .*script evaluation failed/);
  expect(detail("04-replay.json")).toMatch(/^refused by the validator: /);
  const cosign = files.find((f) => f.name === "08-needs-cosign.json");
  const amount = BigInt((cosign?.body as { invoice: { amount: string } }).invoice.amount);
  expect(amount).toBeLessThanOrEqual(DEMO_TERMS.supplier.maxPerInvoice);
  expect(amount).toBeGreaterThan(DEMO_TERMS.supplier.cosignAbove);
  // The library's transaction builder refuses it first, since no owner wallet signed. No script ran.
  expect(detail("08-needs-cosign.json")).toBe(
    "refused by the library before any script ran: An invoice above the cosign threshold needs the owner wallet",
  );
}, 300_000);
