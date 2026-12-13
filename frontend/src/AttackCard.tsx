import { newSupplierKey, type SignedInvoice } from "agentspend-off-chain";
import { useState } from "react";
import { Outcome, useInvoiceFlow } from "./invoice-flow";
import { DEMO_SUPPLIERS, demoInvoice } from "./lib/fake";
import { useSession } from "./session";
import type { KeyHolder } from "./SupplierTool";
import { Card } from "./ui";

type Scenario = "valid" | "over" | "again" | "stranger";

const SCENARIOS: [Scenario, string][] = [
  ["valid", "Valid invoice, 50 ADA"],
  ["over", "Over the cap, 700 ADA"],
  ["again", "Same invoice twice"],
  ["stranger", "Unknown supplier"],
];

/** One press signs an invoice as a demo supplier and has the agent try to pay it. */
export function AttackCard({ keys }: { keys: KeyHolder }) {
  const { ref, account, busy } = useSession();
  const flow = useInvoiceFlow(`attack.paid.${ref?.walletTokenName ?? ""}`);
  const [signed, setSigned] = useState<SignedInvoice>();

  const scenario = async (kind: Scenario) => {
    const [northwind] = DEMO_SUPPLIERS;
    const key = kind === "stranger" ? newSupplierKey() : northwind;
    if (!key || !ref) return;
    keys.set(key, true);
    flow.clear();
    // Read at press time: the story may have paid since the session last polled.
    const fresh = await account?.state();
    const last =
      fresh?.suppliers.find((t) => t.supplier === key.publicKey)?.lastNonce ??
      0n;
    const bill = (nonce: bigint, ada: bigint) =>
      demoInvoice(ref, key, nonce, ada);
    // A replay needs an earlier paid invoice to repeat, so a fresh account pays one first.
    if (kind === "again" && last === 0n) await flow.pay(bill(1n, 50n));
    const inv =
      kind === "again"
        ? bill(last === 0n ? 1n : last, 50n)
        : bill(last + 1n, kind === "over" ? 700n : 50n);
    setSigned(inv);
    await flow.pay(inv);
  };

  return (
    <Card title="Try an attack">
      <p className="muted">
        One press signs an invoice as a demo supplier and has the agent try to
        pay it. The account answers below.
      </p>
      <div className="row">
        {SCENARIOS.map(([kind, label]) => (
          <button
            key={kind}
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => void scenario(kind)}
          >
            {label}
          </button>
        ))}
      </div>
      <Outcome
        paid={flow.paid}
        verdict={flow.verdict}
        submitted={flow.submitted}
        again={signed ? () => void flow.test(signed, true) : undefined}
      />
    </Card>
  );
}
