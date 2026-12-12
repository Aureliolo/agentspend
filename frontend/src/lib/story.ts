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

/** The one plain sentence per rule the story shows. Any other rule falls back to REASON_TEXT. */
const PLAIN_REFUSAL: Partial<Record<CheckReason, string>> = {
  "replayed-nonce": "Refused: this bill was already paid.",
  "unknown-supplier": "Refused: this supplier is not on your list.",
  "over-invoice-cap":
    "Refused: this bill is bigger than the most you allow for this supplier.",
  frozen: "Refused: you froze the account, so nothing can be paid.",
};

export interface StoryCard {
  kind: "paid" | "refused" | "note";
  title: string;
  verdict: string;
  /** Chain terms, shown only behind the details toggle. */
  chain: string;
  facts: { label: string; value: string }[];
}

const plain = (r: CheckReason): string =>
  PLAIN_REFUSAL[r] ?? `Refused: ${REASON_TEXT[r]}.`;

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
    "The wallet script spends its UTxO with a redeemer that carries the signed invoice. The mandate script checks the supplier signature, the amount against the limits and that the invoice number is higher than the last one. All of it passes, so the transaction is valid.",
  );
  await attempt(
    "The agent tries the same bill again",
    honest,
    "",
    "The mandate script compares the invoice number with the last one stored in the supplier's datum. It is not higher, so validity fails and the transaction is rejected.",
  );
  await attempt(
    "The agent tries a bill from a supplier it does not know",
    sign(stranger, { nonce: 1n, amount: 40n * ADA }),
    "",
    "The invoice is signed with a key that has no entry in the account's supplier list. No script hash or datum matches it, so the validator fails.",
  );
  await attempt(
    "The agent tries a bill of 700 ADA from Northwind Cloud",
    sign(northwind, { nonce: 4n, amount: 700n * ADA }),
    "",
    "The supplier's datum holds a maximum per invoice. The redeemer asks for more than that, so the mandate script fails.",
  );
  await account.freeze();
  cards.push({
    kind: "note",
    title: "You freeze the account",
    verdict:
      "The owner switches the freeze on. No payment can pass until it is off.",
    chain:
      "Freezing sets the pause flag in the Settings UTxO. The mandate script reads that UTxO as a reference input.",
    facts: [],
  });
  await attempt(
    "The agent tries a normal 20 ADA bill after the freeze",
    sign(northwind, { nonce: 4n, amount: 20n * ADA }),
    "",
    "The mandate script sees the pause flag in the reference input and fails every spend, however good the invoice is.",
  );
  return cards;
}
