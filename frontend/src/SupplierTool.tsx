import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { CheckResult, SignedInvoice } from "agentspend-off-chain";
import { useState, type SubmitEvent } from "react";
import { DEMO_SUPPLIERS } from "./lib/fake";
import {
  invoiceUnit,
  parseAda,
  REASON_TEXT,
  shortHex,
  signedInvoiceJson,
} from "./lib/format";
import { message, useSession } from "./session";
import { Card, Field } from "./ui";

const KEY_STORE = "agentspend.supplierKey";
const WEEK_MS = 7 * 86_400_000;

interface KeyPair {
  secretKey: string;
  publicKey: string;
}

function localInput(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

export function SupplierTool() {
  const { backend, account, ref, state, recordRefusal, actOn, busy } =
    useSession();
  const [pair, setPair] = useState<KeyPair | undefined>(() => {
    const raw = localStorage.getItem(KEY_STORE);
    return raw ? (JSON.parse(raw) as KeyPair) : undefined;
  });
  const [f, setF] = useState(() => ({
    account: ref?.walletTokenName ?? "",
    payee: "",
    asset: "",
    amount: "",
    nonce: "1",
    due: localInput(Date.now() + WEEK_MS),
    description: "",
  }));
  const [signed, setSigned] = useState<SignedInvoice>();
  const [verdict, setVerdict] = useState<CheckResult>();
  const [error, setError] = useState<string>();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF({ ...f, [k]: e.target.value });
  };

  const keep = (p: KeyPair) => {
    const terms = state?.suppliers.find((s) => s.supplier === p.publicKey);
    setF((prev) => ({
      ...prev,
      nonce: ((terms?.lastNonce ?? 0n) + 1n).toString(),
    }));
    localStorage.setItem(KEY_STORE, JSON.stringify(p));
    setPair(p);
    setSigned(undefined);
    setVerdict(undefined);
  };

  const sign = (e: SubmitEvent) => {
    e.preventDefault();
    if (!pair) {
      setError("Generate a key first");
      return;
    }
    const isAda = f.asset.trim() === "";
    const amount = isAda
      ? parseAda(f.amount)
      : /^\d+$/.test(f.amount)
        ? BigInt(f.amount)
        : undefined;
    const [policy = "", name = ""] = f.asset.trim().split(".");
    if (amount === undefined || amount === 0n) {
      setError("Enter an amount above zero");
      return;
    }
    if (!/^\d+$/.test(f.nonce)) {
      setError("The invoice number must be a whole number");
      return;
    }
    if (!f.payee.startsWith("addr")) {
      setError("Enter the address that should be paid");
      return;
    }
    if (f.account === "") {
      setError("Enter the account id");
      return;
    }
    const due = new Date(f.due).getTime();
    if (Number.isNaN(due)) {
      setError("Enter a due date");
      return;
    }
    setError(undefined);
    setVerdict(undefined);
    setSigned(
      backend.signInvoice(
        {
          account: f.account.trim(),
          supplier: pair.publicKey,
          nonce: BigInt(f.nonce),
          payee: f.payee.trim(),
          policy,
          asset: name,
          amount,
          due,
          reference: bytesToHex(
            sha256(new TextEncoder().encode(f.description)),
          ),
        },
        pair.secretKey,
      ),
    );
  };

  const test = async (): Promise<CheckResult | undefined> => {
    if (!signed || !account) return undefined;
    try {
      const result = await account.check([signed]);
      setVerdict(result);
      const refused = result.perInvoice[0];
      if (refused && !refused.ok) {
        recordRefusal({
          id: `dry-${Date.now().toString()}`,
          time: Date.now(),
          supplier: signed.invoice.supplier,
          nonce: signed.invoice.nonce,
          amount: signed.invoice.amount,
          unit: invoiceUnit(signed.invoice),
          reasons: refused.reasons,
        });
      }
      return result;
    } catch (e) {
      setError(message(e));
      return undefined;
    }
  };

  const json = signed ? signedInvoiceJson(signed) : "";
  const known = state?.suppliers.some((s) => s.supplier === pair?.publicKey);

  return (
    <div className="stack">
      <Card title="Your signing key">
        <p className="muted">
          The key stays in this browser. Give the public key to the business so
          it can approve you.
        </p>
        {pair ? (
          <dl className="facts">
            <dt>Public key</dt>
            <dd className="mono wrap">{pair.publicKey}</dd>
          </dl>
        ) : null}
        <div className="row">
          <button
            type="button"
            className="btn"
            onClick={() => {
              keep(backend.newSupplierKey());
            }}
          >
            {pair ? "Generate a new key" : "Generate a key"}
          </button>
          {backend.mode === "demo"
            ? DEMO_SUPPLIERS.map((s) => (
                <button
                  key={s.name}
                  type="button"
                  className="btn quiet"
                  onClick={() => {
                    keep(s);
                  }}
                >
                  Use demo supplier {s.name}
                </button>
              ))
            : null}
        </div>
        {pair && state && !known ? (
          <p className="muted">
            This key is not on the account's approved list yet.
          </p>
        ) : null}
      </Card>

      <Card title="Write an invoice">
        <form className="form" onSubmit={sign}>
          <div className="grid">
            <Field label="Account id">
              <input
                className="mono"
                value={f.account}
                onChange={set("account")}
              />
            </Field>
            <Field label="Pay to (address)">
              <input className="mono" value={f.payee} onChange={set("payee")} />
            </Field>
            <Field
              label="Amount"
              hint={
                f.asset.trim() === "" ? "In ADA" : "In the asset’s own units"
              }
            >
              <input
                inputMode="decimal"
                value={f.amount}
                onChange={set("amount")}
              />
            </Field>
            <Field
              label="Asset"
              hint="Leave blank for ADA, or write policy.assetNameHex."
            >
              <input className="mono" value={f.asset} onChange={set("asset")} />
            </Field>
            <Field
              label="Invoice number"
              hint="Must be higher than your last paid number."
            >
              <input
                inputMode="numeric"
                value={f.nonce}
                onChange={set("nonce")}
              />
            </Field>
            <Field label="Payable until">
              <input
                type="datetime-local"
                value={f.due}
                onChange={set("due")}
              />
            </Field>
            <Field
              label="What it is for"
              hint="Only its hash goes into the invoice."
            >
              <input value={f.description} onChange={set("description")} />
            </Field>
          </div>
          {error ? (
            <p role="alert" className="error">
              {error}
            </p>
          ) : null}
          <button className="btn primary" type="submit">
            Sign invoice
          </button>
        </form>
      </Card>

      {signed ? (
        <Card title="Signed invoice">
          <p className="muted">
            From {shortHex(signed.invoice.supplier, 6)}. Send this to the agent.
          </p>
          <textarea
            className="mono"
            readOnly
            rows={12}
            value={json}
            aria-label="Signed invoice JSON"
          />
          <div className="row">
            <button
              type="button"
              className="btn"
              onClick={() => void navigator.clipboard.writeText(json)}
            >
              Copy
            </button>
            <a
              className="btn"
              download={`invoice-${signed.invoice.nonce.toString()}.json`}
              href={`data:application/json;charset=utf-8,${encodeURIComponent(json)}`}
            >
              Download
            </a>
            {account ? (
              <button type="button" className="btn" onClick={() => void test()}>
                Check against the account
              </button>
            ) : null}
            {account && backend.mode === "demo" ? (
              <button
                type="button"
                className="btn primary"
                disabled={busy}
                onClick={() => {
                  void test().then((r) => {
                    if (r?.ok)
                      void actOn("Pay invoice", (wallet, acc) =>
                        acc.pay([signed], wallet),
                      );
                  });
                }}
              >
                Submit as the agent
              </button>
            ) : null}
          </div>
          {verdict ? (
            <div
              role="status"
              className={verdict.ok ? "verdict ok" : "verdict no"}
            >
              {verdict.ok ? (
                "The account would accept this invoice."
              ) : (
                <ul>
                  {verdict.perInvoice
                    .flatMap((p) => p.reasons)
                    .map((r) => (
                      <li key={r}>{REASON_TEXT[r]}</li>
                    ))}
                </ul>
              )}
            </div>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
