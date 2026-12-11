import { describe, expect, it } from "vitest";

import { checkInvoices } from "./check.js";
import { newSupplierKey, signInvoice } from "./invoice.js";
import type { AccountState, CheckReason, Invoice, SignedInvoice, SupplierTerms } from "./types.js";

const key = newSupplierKey();
const WALLET_HASH = "cc".repeat(28);
const ACCOUNT = WALLET_HASH + "aa".repeat(32);
const TOKEN = "ab".repeat(28) + "544f4b";
const NOW = 1_000_000;

const state = (over: Partial<AccountState> = {}): AccountState =>
  ({
    ref: { walletScriptHash: WALLET_HASH, walletTokenName: "aa".repeat(32) },
    balance: [
      { unit: "lovelace", quantity: 100_000_000n },
      { unit: TOKEN, quantity: 50n },
    ],
    suppliers: [
      {
        supplier: key.publicKey,
        policy: "",
        asset: "",
        maxPerInvoice: 20_000_000n,
        cosignAbove: 10_000_000n,
        maxPerPeriod: 40_000_000n,
        period: 0n,
        spentInPeriod: 0n,
        lastNonce: 3n,
      },
    ],
    coinsPerUtxoSize: 4310,
    walletMinLovelace: 2_000_000n,
    adaPerOutput: 2_000_000n,
    periodCap: { periodMs: 86_400_000, maxLovelace: 60_000_000n, spentThisPeriod: 0n, periodEnd: 0 },
    feeCap: 5_000_000n,
    allowedAssets: [TOKEN],
    frozen: false,
    ...over,
  }) as AccountState;

const withTerms = (over: Partial<SupplierTerms>): AccountState => {
  const base = state();
  return { ...base, suppliers: base.suppliers.map((s) => ({ ...s, ...over })) };
};

const invoice = (over: Partial<Invoice> = {}): Invoice => ({
  account: ACCOUNT,
  supplier: key.publicKey,
  nonce: 4n,
  payee: "addr_test1qz2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3jcu5d8ps7zex2k2xt3uqxgjqnnj83ws8lhrn648jjxtwq2ytjqp",
  policy: "",
  asset: "",
  amount: 5_000_000n,
  due: NOW + 1000,
  reference: "",
  ...over,
});

const signed = (over: Partial<Invoice> = {}) => signInvoice(invoice(over), key.secretKey);
const reasons = (s: AccountState, invoices: SignedInvoice[]) =>
  checkInvoices(s, invoices, NOW).perInvoice.map((p) => p.reasons);

describe("checkInvoices", () => {
  it("accepts a valid invoice", () => {
    const result = checkInvoices(state(), [signed()], NOW);
    expect(result).toMatchObject({ ok: true, perInvoice: [{ ok: true, reasons: [] }] });
  });

  const cases: [CheckReason, AccountState, SignedInvoice][] = [
    ["unknown-supplier", state({ suppliers: [] }), signed()],
    ["bad-signature", state(), { ...signed(), invoice: invoice({ amount: 6_000_000n }) }],
    ["wrong-account", state(), signed({ account: "bb".repeat(32) })],
    ["replayed-nonce", state(), signed({ nonce: 3n })],
    ["expired", state(), signed({ due: NOW - 1 })],
    ["over-invoice-cap", withTerms({ cosignAbove: 99_000_000n }), signed({ amount: 20_000_001n })],
    ["needs-owner-cosign", state(), signed({ amount: 10_000_001n })],
    ["over-period-cap", state({ periodCap: { ...state().periodCap, spentThisPeriod: 56_000_000n } }), signed()],
    ["asset-not-allowed", { ...withTerms({ policy: "ab".repeat(28), asset: "544f4b" }), allowedAssets: [] }, signed({ policy: "ab".repeat(28), asset: "544f4b", amount: 1n })],
    ["frozen", state({ frozen: true }), signed()],
    ["invalid-amount", state(), signed({ amount: 0n })],
    ["wrong-asset", withTerms({ policy: "ab".repeat(28), asset: "544f4b" }), signed()],
    ["over-supplier-period-cap", withTerms({ maxPerPeriod: 4_000_000n }), signed()],
    ["below-min-utxo", state(), signed({ amount: 1n })],
    ["wallet-below-min-utxo", state({ balance: [{ unit: "lovelace", quantity: 6_000_000n }] }), signed()],
    ["insufficient-funds", state({ balance: [{ unit: "lovelace", quantity: 4_000_000n }] }), signed()],
  ];
  for (const [reason, s, invoiceUnderTest] of cases) {
    it(`reports ${reason} and nothing else`, () => {
      expect(reasons(s, [invoiceUnderTest])).toEqual([[reason]]);
    });
  }

  it("refuses an asset name without a policy instead of throwing", () => {
    const [refused] = reasons(state(), [signed({ asset: "544f4b" })]);
    expect(refused).toContain("wrong-asset");
  });

  it("charges a token invoice its ada per output and its token amount", () => {
    const token = signed({ policy: "ab".repeat(28), asset: "544f4b", amount: 51n });
    const tokens = withTerms({ policy: "ab".repeat(28), asset: "544f4b" });
    expect(reasons(tokens, [token])).toEqual([["insufficient-funds"]]);
    const tight = { ...tokens, periodCap: { ...tokens.periodCap, maxLovelace: 1_999_999n } };
    expect(reasons(tight, [signed({ policy: "ab".repeat(28), asset: "544f4b", amount: 1n })])).toEqual([["over-period-cap"]]);
  });

  it("requires nonces to increase within a batch and counts the batch against the caps", () => {
    const batch = [signed({ nonce: 4n }), signed({ nonce: 4n }), signed({ nonce: 5n })];
    expect(reasons(state(), batch)).toEqual([[], ["replayed-nonce"], []]);
    const heavy = [signed({ nonce: 4n, amount: 10_000_000n }), signed({ nonce: 5n, amount: 10_000_000n })];
    const s = state({ periodCap: { ...state().periodCap, maxLovelace: 15_000_000n } });
    expect(reasons(s, heavy)).toEqual([[], ["over-period-cap"]]);
    expect(checkInvoices(s, heavy, NOW).ok).toBe(false);
  });
});
