import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";

import type {
  AccountState,
  AgentSpendApi,
  CheckReason,
  CheckResult,
  Hex,
  Invoice,
  Lib,
  Payment,
  SignedInvoice,
} from "../src/api.js";

const PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex");
const SPKI = Buffer.from("302a300506032b6570032100", "hex");

const bytes = (i: Invoice): Buffer =>
  Buffer.from(JSON.stringify(i, (_k, v: unknown) => (typeof v === "bigint" ? v.toString() : v)));

export const fakeSigning: Pick<Lib, "signInvoice" | "verifyInvoice" | "newSupplierKey"> = {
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
export class FakeAccount implements AgentSpendApi {
  readonly paid: Payment[] = [];
  private readonly nonces = new Map<Hex, bigint>();

  constructor(
    readonly account: Hex,
    suppliers: Hex[],
    private readonly maxPerInvoice = 50_000_000n,
  ) {
    for (const s of suppliers) this.nonces.set(s, 0n);
  }

  state(): Promise<AccountState> {
    return Promise.resolve({ frozen: false, cosignAbove: 40_000_000n } as unknown as AccountState);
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
      }
      return { invoice: i, ok: reasons.length === 0, reasons };
    });
    return Promise.resolve({ ok: perInvoice.every((p) => p.ok), perInvoice });
  }

  async pay(invoices: SignedInvoice[]): Promise<Hex> {
    const result = await this.check(invoices);
    const bad = result.perInvoice.flatMap((p) => p.reasons);
    if (bad.length > 0) throw new Error(`script evaluation failed: ${bad.join(", ")}`);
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
