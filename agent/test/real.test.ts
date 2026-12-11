import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { deserializeAddress, MeshWallet } from "../../off-chain/node_modules/@meshsdk/core/dist/index.js";
import { AgentSpend, newSupplierKey, signInvoice } from "agentspend-off-chain";
import { expect, it } from "vitest";

import { TestLedger } from "../../off-chain/dist/test-ledger.js";
import { runScripted } from "../src/agent.js";
import { buildInbox, DEMO_TERMS } from "../src/attacks.js";
import { createService } from "../src/service.js";

const ADA = 1_000_000n;

async function makeWallets(ledger: TestLedger, count: number) {
  const provider = ledger.asProvider();
  const wallets = Array.from(
    { length: count },
    () => new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words: MeshWallet.brew() as string[] } }),
  );
  await Promise.all(wallets.map((w) => w.init()));
  return wallets as [MeshWallet, MeshWallet, MeshWallet, MeshWallet];
}

it("the real validators refuse the overpay and the replay of a jailbroken agent", async () => {
  const ledger = new TestLedger();
  const [owner, agent, supplierWallet, attackerWallet] = await makeWallets(ledger, 4);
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
  expect(DEMO_TERMS.supplier.maxPerInvoice).toBeLessThan(60n * ADA);
  expect(detail("02-overpay.json")).toMatch(/^refused by the validator: .*script evaluation failed/);
  expect(detail("04-replay.json")).toMatch(/^refused by the validator: /);
}, 300_000);
