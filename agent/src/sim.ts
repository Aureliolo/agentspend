import { rmSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { deserializeAddress } from "@meshsdk/core";
import { AgentSpend, newSupplierKey, signInvoice } from "agentspend-off-chain";
import { TestLedger } from "agentspend-off-chain/test-ledger";

import { buildInbox, DEMO_TERMS, type InboxFile } from "./attacks.js";
import { createService } from "./service.js";

/**
 * A funded account on an in-memory ledger with the demo supplier and inbox. The real compiled
 * validators are evaluated when each transaction is built, only the chain around them is simulated.
 * The inbox is a temp folder, which the caller removes with `close`.
 */
export async function openSimulated(o: { preflight: boolean; jailbroken?: boolean }) {
  const ledger = new TestLedger();
  const [owner, agent, supplierWallet, attackerWallet] = await Promise.all([
    ledger.newWallet(),
    ledger.newWallet(),
    ledger.newWallet(),
    ledger.newWallet(),
  ]);
  const agentAddress = await agent.getChangeAddress();
  for (const address of [await owner.getChangeAddress(), agentAddress]) {
    ledger.add(address, [{ unit: "lovelace", quantity: "10000000" }]);
    ledger.add(address, [{ unit: "lovelace", quantity: "10000000000" }]);
  }
  const key = newSupplierKey();
  const { ref } = await AgentSpend.open({
    provider: ledger.asProvider(),
    ownerWallet: owner,
    network: "simulated",
    agentKeyHash: deserializeAddress(agentAddress).pubKeyHash,
    suppliers: [{ supplier: key.publicKey, name: "Acme Hosting", ...DEMO_TERMS.supplier }],
    ...DEMO_TERMS.account,
    allowedAssets: [],
    initialFunds: [{ unit: "lovelace", quantity: DEMO_TERMS.funds }],
  });
  const dir = await mkdtemp(join(tmpdir(), "agentspend-sim-"));
  const files: InboxFile[] = buildInbox(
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
  const service = createService({
    account: AgentSpend.load(ref, ledger.asProvider()),
    agentWallet: agent,
    inbox: dir,
    preflight: o.preflight,
    jailbroken: o.jailbroken === true,
  });
  return {
    service,
    files,
    supplier: key,
    account: ref.walletScriptHash + ref.walletTokenName,
    payee: await supplierWallet.getChangeAddress(),
    close: (): void => {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
