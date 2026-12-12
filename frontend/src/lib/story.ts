import {
  newSupplierKey,
  signInvoice,
  type CheckReason,
  type Hex,
  type Invoice,
  type SignedInvoice,
} from "agentspend-off-chain";
import { createFakeBackend, DEMO_PAYEE, DEMO_SUPPLIERS } from "./fake";
import type { FakeAccount } from "./fake";
import { REASON_TEXT, shortHex } from "./format";

const ADA = 1_000_000n;
const HOUR = 3_600_000;

export interface StoryCard {
  kind: "paid" | "refused" | "note";
  title: string;
  verdict: string;
  /** Chain terms, shown only behind the details toggle. */
  chain: string;
  facts: { label: string; value: string }[];
}

const plain = (r: CheckReason): string => `Refused. ${REASON_TEXT[r]}`;

/** Plays the whole story on a fresh simulated account and returns its cards in order. */
export async function playStory(): Promise<StoryCard[]> {
  const backend = createFakeBackend();
  const ref = backend.seed;
  const [northwind] = DEMO_SUPPLIERS;
  if (!ref || !northwind) throw new Error("The demo account has no seed");
  const account = backend.load(ref) as FakeAccount;
  const stranger = newSupplierKey();
  const cards: StoryCard[] = [];

  const sign = (
    key: { publicKey: string; secretKey: string },
    patch: Partial<Invoice>,
  ): SignedInvoice =>
    signInvoice(
      {
        account: ref.walletScriptHash + ref.walletTokenName,
        supplier: key.publicKey,
        nonce: 3n,
        payee: DEMO_PAYEE,
        policy: "",
        asset: "",
        amount: 50n * ADA,
        due: Date.now() + HOUR,
        reference: "",
        ...patch,
      },
      key.secretKey,
    );

  const attempt = async (
    title: string,
    signed: SignedInvoice,
    paidText: string,
    chain: string,
  ): Promise<void> => {
    const { invoice } = signed;
    const result = await account.check([signed]);
    const reasons = result.perInvoice.flatMap((p) => p.reasons);
    const facts = [
      { label: "Supplier key", value: shortHex(invoice.supplier, 6) },
      { label: "Invoice number", value: invoice.nonce.toString() },
      { label: "Amount", value: `${invoice.amount.toString()} lovelace` },
    ];
    if (result.ok) {
      const txHash: Hex = await account.pay([signed], undefined);
      cards.push({
        kind: "paid",
        title,
        verdict: paidText,
        chain,
        facts: [...facts, { label: "Transaction", value: shortHex(txHash, 8) }],
      });
      return;
    }
    cards.push({
      kind: "refused",
      title,
      verdict: reasons.slice(0, 1).map(plain).join(""),
      chain,
      facts: [
        ...facts,
        { label: "Rule that said no", value: reasons.join(", ") },
      ],
    });
  };

  const honest = sign(northwind, {});
  await attempt(
    "The agent pays an honest bill: 50 ADA to Northwind Cloud",
    honest,
    "Paid: the supplier is on your list and the bill is within your limits.",
    "Here the off-chain library checks the signed invoice against the account's rules. On a real chain the invoice_mandate script enforces the same rules, reading the invoices from its Pay redeemer. Every rule passes.",
  );
  await attempt(
    "The agent tries the same bill again",
    honest,
    "",
    "Rule 4: an invoice number must be higher than the supplier's last_nonce, which the account keeps in its mandate state. This one is not.",
  );
  await attempt(
    "The agent tries a bill from a supplier it does not know",
    sign(stranger, { nonce: 1n, amount: 40n * ADA }),
    "",
    "Rule 2: the supplier key must be in the mandate's list of suppliers. This key is not.",
  );
  await attempt(
    "The agent tries a bill of 700 ADA from Northwind Cloud",
    sign(northwind, { nonce: 4n, amount: 700n * ADA }),
    "",
    "Rule 6: an invoice may not exceed the supplier's max_per_invoice, which the mandate state holds.",
  );
  await account.freeze();
  cards.push({
    kind: "note",
    title: "You freeze the account",
    verdict:
      "The owner switches the freeze on. No payment can pass until it is off.",
    chain:
      "Freezing sets pause_protocol in the Settings UTxO, which every Pay reads as a reference input. Owner actions such as Manage still work.",
    facts: [],
  });
  await attempt(
    "The agent tries a normal 20 ADA bill after the freeze",
    sign(northwind, { nonce: 4n, amount: 20n * ADA }),
    "",
    "Rule 1: Pay needs pause_protocol to be false in the Settings reference input. After the freeze it is true.",
  );
  return cards;
}
