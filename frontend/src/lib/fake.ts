import { ed25519 } from "@noble/curves/ed25519.js";
import { bytesToHex, hexToBytes } from "@noble/curves/utils.js";
import type {
  AccountRef,
  AccountState,
  CheckReason,
  CheckResult,
  Hex,
  Invoice,
  Payment,
  SignedInvoice,
  SupplierTerms,
} from "agentspend-off-chain";
import type { Account, Backend, OpenParams } from "./backend";
import { invoiceUnit } from "./format";

const DAY = 86_400_000;

function newSupplierKey(): { secretKey: Hex; publicKey: Hex } {
  const secret = ed25519.utils.randomSecretKey();
  return {
    secretKey: bytesToHex(secret),
    publicKey: bytesToHex(ed25519.getPublicKey(secret)),
  };
}

// Demo stand-in for the validator's Plutus-data CBOR: stable bytes to sign.
function encodeInvoice(i: Invoice): Uint8Array {
  const json = JSON.stringify(i, (_k, v: unknown) =>
    typeof v === "bigint" ? v.toString() : v,
  );
  return new TextEncoder().encode(json);
}

function signInvoice(i: Invoice, secretKey: Hex): SignedInvoice {
  return {
    invoice: i,
    signature: bytesToHex(
      ed25519.sign(encodeInvoice(i), hexToBytes(secretKey)),
    ),
  };
}

function verifyInvoice(s: SignedInvoice): boolean {
  try {
    return ed25519.verify(
      hexToBytes(s.signature),
      encodeInvoice(s.invoice),
      hexToBytes(s.invoice.supplier),
    );
  } catch {
    return false;
  }
}

const randomHash = (): Hex => bytesToHex(ed25519.utils.randomSecretKey());

export class FakeAccount implements Account {
  private readonly payments: Payment[];

  constructor(
    private s: AccountState,
    payments: Payment[] = [],
    private readonly clock: () => number = Date.now,
  ) {
    this.payments = payments;
  }

  state(): Promise<AccountState> {
    return Promise.resolve(structuredClone(this.s));
  }

  history(): Promise<Payment[]> {
    return Promise.resolve(structuredClone(this.payments));
  }

  check(invoices: SignedInvoice[], at = this.clock()): Promise<CheckResult> {
    return Promise.resolve(this.evaluate(invoices, at, false));
  }

  pay(
    invoices: SignedInvoice[],
    _agent: unknown,
    owner?: unknown,
  ): Promise<Hex> {
    const now = this.clock();
    const result = this.evaluate(invoices, now, owner !== undefined);
    if (!result.ok) {
      const why = result.perInvoice.flatMap((p) => p.reasons).join(", ");
      return Promise.reject(
        new Error(`The demo account refuses this payment: ${why}`),
      );
    }
    const txHash = randomHash();
    for (const { invoice: i } of invoices) {
      const unit = invoiceUnit(i);
      const bal = this.s.balance.find((b) => b.unit === unit);
      if (bal) bal.quantity -= i.amount;
      const terms = this.s.suppliers.find((t) => t.supplier === i.supplier);
      if (terms) terms.lastNonce = i.nonce;
      if (unit === "lovelace") this.s.periodCap.spentThisPeriod += i.amount;
      this.payments.push({
        txHash,
        time: now,
        invoice: {
          supplier: i.supplier,
          nonce: i.nonce,
          payee: i.payee,
          unit,
          amount: i.amount,
        },
      });
    }
    return Promise.resolve(txHash);
  }

  fund(assets: { unit: string; quantity: bigint }[]): Promise<Hex> {
    for (const a of assets) {
      const bal = this.s.balance.find((b) => b.unit === a.unit);
      if (bal) bal.quantity += a.quantity;
      else this.s.balance.push({ ...a });
    }
    return Promise.resolve(randomHash());
  }

  setSuppliers(
    suppliers: SupplierTerms[],
    cosignAbove: bigint,
    adaPerOutput: bigint,
  ): Promise<Hex> {
    this.s.suppliers = structuredClone(suppliers);
    this.s.cosignAbove = cosignAbove;
    this.s.adaPerOutput = adaPerOutput;
    return Promise.resolve(randomHash());
  }

  freeze(): Promise<Hex> {
    this.s.frozen = true;
    return Promise.resolve(randomHash());
  }

  unfreeze(): Promise<Hex> {
    this.s.frozen = false;
    return Promise.resolve(randomHash());
  }

  private evaluate(
    invoices: SignedInvoice[],
    at: number,
    cosigned: boolean,
  ): CheckResult {
    const s = this.s;
    const lastNonce = new Map(
      s.suppliers.map((t) => [t.supplier, t.lastNonce]),
    );
    const left = new Map(s.balance.map((b) => [b.unit, b.quantity]));
    const rolled = at > s.periodCap.periodEnd;
    let spent = rolled ? 0n : s.periodCap.spentThisPeriod;
    const perInvoice = invoices.map((signed) => {
      const i = signed.invoice;
      const unit = invoiceUnit(i);
      const terms = s.suppliers.find((t) => t.supplier === i.supplier);
      const reasons: CheckReason[] = [];
      if (!terms) reasons.push("unknown-supplier");
      if (!verifyInvoice(signed)) reasons.push("bad-signature");
      if (i.account !== s.ref.walletTokenName) reasons.push("wrong-account");
      if (terms && i.nonce <= (lastNonce.get(i.supplier) ?? 0n))
        reasons.push("replayed-nonce");
      if (at > i.due) reasons.push("expired");
      if (terms && i.amount > terms.maxPerInvoice)
        reasons.push("over-invoice-cap");
      if (!cosigned && i.amount > s.cosignAbove)
        reasons.push("needs-owner-cosign");
      if (unit === "lovelace" && spent + i.amount > s.periodCap.maxLovelace) {
        reasons.push("over-period-cap");
      }
      if (!s.allowedAssets.includes(unit)) reasons.push("asset-not-allowed");
      if (s.frozen) reasons.push("frozen");
      if ((left.get(unit) ?? 0n) < i.amount) reasons.push("insufficient-funds");
      const ok = reasons.length === 0;
      if (ok) {
        lastNonce.set(i.supplier, i.nonce);
        left.set(unit, (left.get(unit) ?? 0n) - i.amount);
        if (unit === "lovelace") spent += i.amount;
      }
      return { invoice: i, ok, reasons };
    });
    return { ok: perInvoice.every((p) => p.ok), perInvoice };
  }
}

function emptyRef(tokenName: Hex): AccountRef {
  return {
    network: "preprod",
    walletScriptHash: randomHash().slice(0, 56),
    walletTokenName: tokenName,
    walletAddress: "addr_test1demo" + tokenName.slice(0, 40),
    mandateScriptHash: randomHash().slice(0, 56),
    settings: { policyId: randomHash().slice(0, 56), tokenName: "" },
    owner: randomHash().slice(0, 56),
    agent: randomHash().slice(0, 56),
    scripts: {},
  };
}

/** Two demo suppliers whose secret keys the supplier view can offer to use. */
export const DEMO_SUPPLIERS = [
  { name: "Northwind Cloud", ...newSupplierKey() },
  { name: "Atlas Freight", ...newSupplierKey() },
];

function seedAccount(): { ref: AccountRef; account: FakeAccount } {
  const ref = emptyRef(randomHash().slice(0, 32));
  const now = Date.now();
  const ada = (n: number): bigint => BigInt(n) * 1_000_000n;
  const [northwind, atlas] = DEMO_SUPPLIERS;
  const state: AccountState = {
    ref,
    balance: [{ unit: "lovelace", quantity: ada(5_000) }],
    suppliers: [
      {
        supplier: northwind?.publicKey ?? "",
        name: northwind?.name ?? "",
        maxPerInvoice: ada(600),
        lastNonce: 2n,
      },
      {
        supplier: atlas?.publicKey ?? "",
        name: atlas?.name ?? "",
        maxPerInvoice: ada(300),
        lastNonce: 1n,
      },
    ],
    cosignAbove: ada(400),
    adaPerOutput: 1_200_000n,
    periodCap: {
      periodMs: DAY,
      maxLovelace: ada(1_000),
      spentThisPeriod: ada(210),
      periodEnd: now + DAY / 2,
    },
    feeCap: ada(2),
    allowedAssets: ["lovelace"],
    frozen: false,
  };
  const paid = (
    supplier: Hex,
    nonce: bigint,
    amount: bigint,
    ago: number,
  ): Payment => ({
    txHash: randomHash(),
    time: now - ago,
    invoice: {
      supplier,
      nonce,
      payee: "addr_test1demo_payee",
      unit: "lovelace",
      amount,
    },
  });
  const payments = [
    paid(northwind?.publicKey ?? "", 2n, ada(120), 5 * 3_600_000),
    paid(atlas?.publicKey ?? "", 1n, ada(90), 3 * 3_600_000),
  ];
  return { ref, account: new FakeAccount(state, payments) };
}

export function createFakeBackend(
  options: { seed: boolean } = { seed: true },
): Backend {
  const accounts = new Map<Hex, FakeAccount>();
  let seed: AccountRef | undefined;
  if (options.seed) {
    const s = seedAccount();
    accounts.set(s.ref.walletTokenName, s.account);
    seed = s.ref;
  }
  return {
    mode: "demo",
    ...(seed ? { seed } : {}),
    newSupplierKey,
    signInvoice,
    open: (params: OpenParams) => {
      const ref = {
        ...emptyRef(randomHash().slice(0, 32)),
        agent: params.agentKeyHash,
      };
      const state: AccountState = {
        ref,
        balance: params.initialFunds?.map((f) => ({ ...f })) ?? [],
        suppliers: params.suppliers,
        cosignAbove: params.cosignAbove,
        adaPerOutput: params.adaPerOutput,
        periodCap: {
          periodMs: params.periodMs,
          maxLovelace: params.periodMaxLovelace,
          spentThisPeriod: 0n,
          periodEnd: Date.now() + params.periodMs,
        },
        feeCap: params.feeCap,
        allowedAssets: params.allowedAssets,
        frozen: false,
      };
      accounts.set(ref.walletTokenName, new FakeAccount(state));
      return Promise.resolve({ ref });
    },
    load: (ref) => {
      const account = accounts.get(ref.walletTokenName);
      if (!account) throw new Error("This demo account no longer exists");
      return account;
    },
  };
}
