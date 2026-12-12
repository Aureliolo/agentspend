import { deserializeAddress, resolveScriptHash } from "@meshsdk/core";
import {
  AgentSpend,
  hasBundledBlueprint,
  newSupplierKey,
  signInvoice,
  ValidatorRefusal,
  type AccountRef,
  type SignedInvoice,
} from "agentspend-off-chain";
import { TestLedger } from "agentspend-off-chain/test-ledger";

const ADA = 1_000_000n;
const ada = (n: number): bigint => BigInt(n) * ADA;

export interface BillResult {
  title: string;
  /** What the validators decided. "failed" means the run broke for a reason that is not a rule. */
  outcome: "accepted" | "refused" | "failed";
  /** The script run that failed, as the evaluator reports it. */
  script: string;
  /** The off-chain package's diagnosis of the same bill, naming the rules it breaks. */
  reasons: string[];
  ms: number;
}

/** Names the script the evaluator reports as failed, by its hash, or the hash itself when it is not one of the account's. */
function failingScript(e: unknown, ref: AccountRef): string {
  const text =
    e instanceof Error && e.cause instanceof Error
      ? e.cause.message
      : String(e);
  const hash = /script: ([0-9a-f]{56})/.exec(text)?.[1];
  if (hash === undefined) return "";
  const known = Object.entries(ref.scripts).find(
    ([, code]) => resolveScriptHash(code, "V3") === hash,
  );
  return known?.[0] ?? hash.slice(0, 8);
}

type Progress = (message: string) => void;

/**
 * Runs bills like the story's on an in-browser ledger with the off-chain pre-check bypassed, so only the
 * compiled validators decide. Resolves to nothing when no blueprint was bundled. A refusal is reported only when the validator run itself failed.
 */
export async function runValidatorChecks(
  progress: Progress,
  row: (r: BillResult) => void,
): Promise<BillResult[] | undefined> {
  if (!hasBundledBlueprint()) return undefined;
  progress("Loading the compiled validators…");
  const ledger = new TestLedger();
  const provider = ledger.asProvider();
  const [owner, agent] = await Promise.all([
    ledger.newWallet(),
    ledger.newWallet(),
  ]);
  for (const w of [owner, agent]) {
    const address = await w.getChangeAddress();
    ledger.add(address, [{ unit: "lovelace", quantity: "10000000" }]);
    ledger.add(address, [{ unit: "lovelace", quantity: "100000000000" }]);
  }
  const northwind = newSupplierKey();
  const atlas = newSupplierKey();
  const stranger = newSupplierKey();

  progress("Opening the account…");
  const { ref } = await AgentSpend.open({
    agentKeyHash: deserializeAddress(await agent.getChangeAddress()).pubKeyHash,
    suppliers: [
      {
        supplier: northwind.publicKey,
        maxPerInvoice: ada(600),
        // Above the 700 ADA bill, so that bill breaks the per-invoice cap alone.
        cosignAbove: ada(1_000),
        maxPerPeriod: ada(2_000),
      },
      {
        supplier: atlas.publicKey,
        maxPerInvoice: ada(300),
        cosignAbove: ada(100),
        maxPerPeriod: ada(2_000),
      },
    ],
    adaPerOutput: ada(2),
    periodMs: 86_400_000,
    periodMaxLovelace: ada(1_000),
    feeCap: ada(5),
    allowedAssets: [],
    initialFunds: [{ unit: "lovelace", quantity: ada(2_000) }],
    provider,
    ownerWallet: owner,
    network: "devnet",
  });
  const account = AgentSpend.load(ref, provider);
  const payee = await agent.getChangeAddress();
  const bill = (
    key: { publicKey: string; secretKey: string },
    nonce: bigint,
    amount: number,
  ): SignedInvoice =>
    signInvoice(
      {
        account: ref.walletScriptHash + ref.walletTokenName,
        supplier: key.publicKey,
        nonce,
        payee,
        policy: "",
        asset: "",
        amount: ada(amount),
        due: Date.now() + 3_600_000,
        reference: "",
      },
      key.secretKey,
    );

  const results: BillResult[] = [];
  const run = async (
    title: string,
    invoice: SignedInvoice,
    submit = false,
  ): Promise<void> => {
    progress(`Asking the validators: ${title}`);
    const start = performance.now();
    let outcome: BillResult["outcome"] = "accepted";
    let script = "";
    let reasons: string[] = [];
    try {
      if (submit) await account.pay([invoice], agent);
      else await account.buildPay([invoice], agent, { unguarded: true });
    } catch (e) {
      outcome = e instanceof ValidatorRefusal ? "refused" : "failed";
      script = failingScript(e, ref);
      if (e instanceof ValidatorRefusal) reasons = e.reasons;
    }
    const r = {
      title,
      outcome,
      script,
      reasons,
      ms: Math.round(performance.now() - start),
    };
    results.push(r);
    row(r);
  };

  await run(
    "Pay an honest bill: 50 ADA to a listed supplier",
    bill(northwind, 1n, 50),
    true,
  );
  await run("Pay the same invoice number again", bill(northwind, 1n, 50));
  await run(
    "Pay a bill from an unknown supplier: 40 ADA",
    bill(stranger, 1n, 40),
  );
  await run(
    "Pay a bill over the per-invoice cap: 700 ADA",
    bill(northwind, 2n, 700),
  );
  await run(
    "Pay a large bill without the owner's co-sign: 150 ADA",
    bill(atlas, 1n, 150),
  );
  await run("Pay a second bill: 600 ADA", bill(northwind, 2n, 600), true);
  await run(
    "Pay a bill that takes the day past its cap: 600 ADA",
    bill(northwind, 3n, 600),
  );
  return results;
}
