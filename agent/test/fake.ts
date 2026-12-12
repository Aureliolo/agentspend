import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";

import { ValidatorRefusal } from "agentspend-off-chain";
import type {
  AccountState,
  CheckReason,
  CheckResult,
  Invoice,
  Payment,
  PayOptions,
  SignedInvoice,
} from "agentspend-off-chain";

import type { Signing } from "../src/attacks.js";
import type { Account } from "../src/service.js";

const PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex");
const SPKI = Buffer.from("302a300506032b6570032100", "hex");

const bytes = (i: Invoice): Buffer =>
  Buffer.from(JSON.stringify(i, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)));

export const fakeSigning: Signing & { verifyInvoice(s: SignedInvoice): boolean } = {
  newSupplierKey() {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    return {
      secretKey: privateKey.export({ type: "pkcs8", format: "der" }).subarray(16).toString("hex"),
      publicKey: publicKey.export({ type: "spki", format: "der" }).subarray(12).toString("hex"),
    };
  },
  signInvoice(invoice, secretKey) {
    const key = createPrivateKey({ key: Buffer.concat([PKCS8, Buffer.from(secretKey, "hex")]), format: "der", type: "pkcs8" });
    return { invoice, signature: sign(null, bytes(invoice), key).toString("hex") };
  },
  verifyInvoice({ invoice, signature }) {
    const key = createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(invoice.supplier, "hex")]), format: "der", type: "spki" });
    return verify(null, bytes(invoice), key, Buffer.from(signature, "hex"));
  },
};

/** The on-chain rules the demo exercises, enforced the way the validators would. */
export class FakeAccount implements Account {
  readonly paid: Payment[] = [];
  private readonly nonces = new Map<string, bigint>();

  constructor(
    readonly account: string,
    suppliers: string[],
    private readonly maxPerInvoice = 50_000_000n,
    private readonly cosignAbove = 30_000_000n,
  ) {
    for (const s of suppliers) this.nonces.set(s, 0n);
  }

  state(): Promise<AccountState> {
    return Promise.resolve({
      ref: { network: "devnet", scripts: { wallet: "5901deadbeef" }, walletTokenName: this.account },
      frozen: false,
    } as unknown as AccountState);
  }

  check(invoices: SignedInvoice[], at = Date.now()): Promise<CheckResult> {
    const perInvoice = invoices.map((s) => {
      const i = s.invoice;
      const reasons: CheckReason[] = [];
      const last = this.nonces.get(i.supplier);
      if (last === undefined) reasons.push("unknown-supplier");
      else {
        if (!fakeSigning.verifyInvoice(s)) reasons.push("bad-signature");
        if (i.account !== this.account) reasons.push("wrong-account");
        if (i.nonce <= last) reasons.push("replayed-nonce");
        if (i.due < at) reasons.push("expired");
        if (i.amount > this.maxPerInvoice) reasons.push("over-invoice-cap");
        if (i.amount > this.cosignAbove) reasons.push("needs-owner-cosign");
      }
      return { invoice: i, ok: reasons.length === 0, reasons };
    });
    return Promise.resolve({ ok: perInvoice.every((p) => p.ok), perInvoice, batch: [] });
  }

  async pay(invoices: SignedInvoice[], _wallet?: unknown, _owner?: unknown, options: PayOptions = {}): Promise<string> {
    if (options.unguarded !== true) {
      // The off-chain builder cannot build a transaction for a due date that has passed, so the chain never sees it.
      if (invoices.some((s) => s.invoice.due < Date.now())) throw new Error("No validity window left in this period or before the due dates");
    }
    const result = await this.check(invoices);
    // The off-chain builder lists the owner as a signer and runs the scripts first, so it asks for the owner wallet only when nothing else fails.
    const onlyCosign = result.perInvoice.every((p) => p.reasons.every((r) => r === "needs-owner-cosign"));
    if (!result.ok && onlyCosign && options.unguarded !== true) throw new Error("An invoice above the cosign threshold needs the owner wallet");
    if (!result.ok) throw new ValidatorRefusal(result, { cause: new Error("script evaluation failed") });
    const txHash = `tx${String(this.paid.length + 1)}`;
    for (const { invoice: i } of invoices) {
      this.nonces.set(i.supplier, i.nonce);
      this.paid.push({
        txHash,
        time: Date.now(),
        invoice: { supplier: i.supplier, nonce: i.nonce, payee: i.payee, unit: "lovelace", amount: i.amount },
      });
    }
    return txHash;
  }

  history(): Promise<Payment[]> {
    return Promise.resolve(this.paid);
  }
}
