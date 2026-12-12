import {
  checkInvoices,
  newSupplierKey,
  signInvoice,
  verifyInvoice,
  type CheckReason,
  type Invoice,
} from "agentspend-off-chain";
import {
  createFakeBackend,
  DEMO_PAYEE,
  DEMO_SUPPLIERS,
  type FakeAccount,
} from "./fake";

const ADA = 1_000_000n;

function setup() {
  const backend = createFakeBackend();
  const seed = backend.seed;
  if (!seed) throw new Error("no seed");
  const account = backend.load(seed) as FakeAccount;
  const [northwind] = DEMO_SUPPLIERS;
  if (!northwind) throw new Error("no demo supplier");
  const invoice = (patch: Partial<Invoice> = {}): Invoice => ({
    account: seed.walletScriptHash + seed.walletTokenName,
    supplier: northwind.publicKey,
    nonce: 10n,
    payee: DEMO_PAYEE,
    policy: "",
    asset: "",
    amount: 100n * ADA,
    due: Date.now() + 60_000,
    reference: "",
    ...patch,
  });
  const sign = (patch?: Partial<Invoice>) =>
    signInvoice(invoice(patch), northwind.secretKey);
  return { account, sign, backend, northwind, invoice };
}

describe("the demo account uses the off-chain package's own signing and checking", () => {
  it("signs invoices the off-chain package verifies and checks them as it does", async () => {
    const { account, sign } = setup();
    const batch = [
      sign(),
      sign({ nonce: 10n, amount: 900n * ADA }),
      sign({ due: 1 }),
    ];
    expect(batch.every(verifyInvoice)).toBe(true);
    const now = Date.now();
    expect(await account.check(batch, now)).toEqual(
      checkInvoices(await account.state(), batch, now),
    );
  });

  it("applies the per-supplier period cap and asset", async () => {
    const { account, sign } = setup();
    const reasons = async (patch: Partial<Invoice>) =>
      (await account.check([sign(patch)])).perInvoice[0]?.reasons;
    expect(await reasons({ policy: "aa".repeat(28), asset: "" })).toContain(
      "wrong-asset",
    );
    // Northwind has spent 120 ADA this period. Lower its own cap, far below the account-wide one.
    const { suppliers, adaPerOutput } = await account.state();
    const [terms] = suppliers;
    if (!terms) throw new Error("no demo supplier terms");
    await account.setSuppliers(
      [{ ...terms, maxPerPeriod: 200n * ADA }],
      adaPerOutput,
    );
    expect(await reasons({ amount: 100n * ADA, nonce: 11n })).toEqual([
      "over-supplier-period-cap",
    ]);
    expect(await reasons({ amount: 50n * ADA, nonce: 11n })).toEqual([]);
  });
});

describe("the demo account applies the same rules as the chain", () => {
  it("seeds no payment above its supplier's co-sign threshold", async () => {
    const { account } = setup();
    const { suppliers } = await account.state();
    for (const p of await account.history()) {
      const terms = suppliers.find((t) => t.supplier === p.invoice.supplier);
      expect(p.invoice.amount).toBeLessThanOrEqual(terms?.cosignAbove ?? 0n);
    }
  });

  it("accepts a good invoice and then refuses it as a replay", async () => {
    const { account, sign } = setup();
    const signed = sign();
    expect((await account.check([signed])).ok).toBe(true);
    await account.pay([signed], undefined);
    const again = await account.check([signed]);
    expect(again.perInvoice[0]?.reasons).toEqual(["replayed-nonce"]);
    expect((await account.state()).periodCap.spentThisPeriod).toBe(310n * ADA);
  });

  it.each<[string, Partial<Invoice>, CheckReason]>([
    ["expired", { due: Date.now() - 1 }, "expired"],
    ["too big for the supplier", { amount: 700n * ADA }, "over-invoice-cap"],
    [
      "above the co-sign threshold",
      { amount: 500n * ADA },
      "needs-owner-cosign",
    ],
    ["for another account", { account: "ff" }, "wrong-account"],
    [
      "in an asset that is not allowed",
      { policy: "aa".repeat(28), asset: "bb" },
      "asset-not-allowed",
    ],
  ])("refuses an invoice that is %s", async (_name, patch, reason) => {
    const { account, sign } = setup();
    expect(
      (await account.check([sign(patch)])).perInvoice[0]?.reasons,
    ).toContain(reason);
  });

  it("refuses a forged signature and an unknown supplier", async () => {
    const { account, sign, invoice } = setup();
    const forged = { ...sign(), invoice: invoice({ amount: 1n }) };
    expect((await account.check([forged])).perInvoice[0]?.reasons).toContain(
      "bad-signature",
    );
    const stranger = newSupplierKey();
    const unknown = signInvoice(
      invoice({ supplier: stranger.publicKey }),
      stranger.secretKey,
    );
    expect((await account.check([unknown])).perInvoice[0]?.reasons).toContain(
      "unknown-supplier",
    );
  });

  it("refuses everything while frozen, and lets the owner above the threshold co-sign", async () => {
    const { account, sign } = setup();
    await account.freeze();
    expect((await account.check([sign()])).perInvoice[0]?.reasons).toContain(
      "frozen",
    );
    await account.unfreeze();
    await expect(
      account.pay([sign({ amount: 500n * ADA })], undefined),
    ).rejects.toThrow("needs-owner-cosign");
    await expect(
      account.pay([sign({ amount: 500n * ADA })], undefined, {}),
    ).resolves.toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses a payment that would pass the period cap", async () => {
    const { account, sign } = setup();
    await account.pay(
      [sign({ amount: 400n * ADA, nonce: 10n })],
      undefined,
      {},
    );
    await account.pay(
      [sign({ amount: 300n * ADA, nonce: 11n })],
      undefined,
      {},
    );
    const over = await account.check([
      sign({ amount: 100n * ADA, nonce: 12n }),
    ]);
    expect(over.perInvoice[0]?.reasons).toEqual(["over-period-cap"]);
  });
});

describe("the seeded payments and the spent figure agree at any hour", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    "2026-12-11T00:05:00Z",
    "2026-12-11T12:00:00Z",
    "2026-12-11T23:55:00Z",
  ])("at %s", async (at) => {
    vi.useFakeTimers({ now: new Date(at) });
    const { account } = setup();
    const state = await account.state();
    const start = state.periodCap.periodEnd - state.periodCap.periodMs;
    const payments = await account.history();
    expect(payments.every((p) => p.time >= start && p.time <= Date.now())).toBe(
      true,
    );
    const total = payments.reduce((sum, p) => sum + p.invoice.amount, 0n);
    expect(total).toBe(state.periodCap.spentThisPeriod);
  });
});
