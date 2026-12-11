import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  newSupplierKey,
  signInvoice,
  type CheckResult,
  type SignedInvoice,
} from "agentspend-off-chain";
import { useState, type ChangeEvent, type SubmitEvent } from "react";
import { DEMO_PAYEE, DEMO_SUPPLIERS } from "./lib/fake";
import {
  invoiceUnit,
  parseAmount,
  parseAsset,
  REASON_TEXT,
  shortHex,
  signedInvoiceJson,
} from "./lib/format";
import { message, useSession } from "./session";
import { Card, Field } from "./ui";

const WEEK_MS = 7 * 86_400_000;

export interface KeyPair {
  secretKey: string;
  publicKey: string;
}

/** The key lives in the parent's memory only, so it survives a tab change but never storage. */
export interface KeyHolder {
  pair: KeyPair | undefined;
  saved: boolean;
  set: (pair: KeyPair | undefined, saved: boolean) => void;
}

function parseKeyFile(text: string): KeyPair {
  const raw: unknown = JSON.parse(text);
  const { secretKey, publicKey } = (raw ?? {}) as Partial<KeyPair>;
  if (
    typeof secretKey !== "string" ||
    typeof publicKey !== "string" ||
    !/^[0-9a-f]{64}$/.test(secretKey) ||
    bytesToHex(ed25519.getPublicKey(hexToBytes(secretKey))) !== publicKey
  )
    throw new Error("This is not a supplier key file");
  return { secretKey, publicKey };
}

function localInput(ms: number): string {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}

export function SupplierTool({ keys }: { keys: KeyHolder }) {
  const { backend, account, ref, state, recordRefusal, actOn, busy } =
    useSession();
  const { pair } = keys;
  const [f, setF] = useState(() => ({
    account: ref ? ref.walletScriptHash + ref.walletTokenName : "",
    payee: backend.mode === "demo" ? DEMO_PAYEE : "",
    asset: "",
    amount: "",
    nonce: "1",
    due: localInput(Date.now() + WEEK_MS),
    description: "",
  }));
  const [signed, setSigned] = useState<SignedInvoice>();
  const [verdict, setVerdict] = useState<CheckResult>();
  const [error, setError] = useState<string>();
  const [cosign, setCosign] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF({ ...f, [k]: e.target.value });
  };

  const keep = (p: KeyPair, saved: boolean) => {
    const terms = state?.suppliers.find((s) => s.supplier === p.publicKey);
    setF((prev) => ({
      ...prev,
      nonce: ((terms?.lastNonce ?? 0n) + 1n).toString(),
    }));
    keys.set(p, saved);
    setSigned(undefined);
    setVerdict(undefined);
  };

  const sign = (e: SubmitEvent) => {
    e.preventDefault();
    if (!pair) {
      setError("Generate a key first");
      return;
    }
    const unit = parseAsset(f.asset);
    if (unit === undefined) {
      setError(
        "Write the asset as policyId.assetNameHex, or leave it blank for ADA",
      );
      return;
    }
    const amount = parseAmount(f.amount, unit.policy === "");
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
    try {
      setSigned(
        signInvoice(
          {
            account: f.account.trim(),
            supplier: pair.publicKey,
            nonce: BigInt(f.nonce),
            payee: f.payee.trim(),
            policy: unit.policy,
            asset: unit.asset,
            amount,
            due,
            reference: bytesToHex(
              sha256(new TextEncoder().encode(f.description)),
            ),
          },
          pair.secretKey,
        ),
      );
    } catch (err) {
      setError(`This invoice cannot be signed: ${message(err)}`);
    }
  };

  const test = async (): Promise<CheckResult | undefined> => {
    if (!signed || !account) return undefined;
    try {
      const checked = await account.check([signed]);
      // The owner's signature answers the co-sign rule, as in the fake account's pay.
      const result: CheckResult = cosign
        ? {
            ...checked,
            perInvoice: checked.perInvoice.map((p) => {
              const reasons = p.reasons.filter(
                (r) => r !== "needs-owner-cosign",
              );
              return { ...p, reasons, ok: reasons.length === 0 };
            }),
          }
        : checked;
      result.ok = result.perInvoice.every((p) => p.ok);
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

  const replaceKey = (make: () => KeyPair, saved: boolean) => {
    if (
      pair &&
      !keys.saved &&
      !window.confirm(
        "The current key has not been downloaded. If you replace it, it is lost for good. Replace it anyway?",
      )
    )
      return;
    keep(make(), saved);
  };

  const loadFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    void file
      .text()
      .then((text) => {
        replaceKey(() => parseKeyFile(text), true);
        setError(undefined);
      })
      .catch((err: unknown) => {
        setError(message(err));
      });
  };

  const json = signed ? signedInvoiceJson(signed) : "";
  const known = state?.suppliers.some((s) => s.supplier === pair?.publicKey);

  return (
    <div className="stack">
      <Card title="Your signing key">
        <p className="muted">
          The key is held in memory only and is gone when you close or reload
          this page. Download it to keep it, and give the public key to the
          business so it can approve you.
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
              replaceKey(newSupplierKey, false);
            }}
          >
            {pair ? "Generate a new key" : "Generate a key"}
          </button>
          {pair ? (
            <a
              className="btn"
              download="agentspend-supplier-key.json"
              href={`data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(pair, null, 2))}`}
              onClick={() => {
                keys.set(pair, true);
              }}
            >
              Download key file
            </a>
          ) : null}
          <label className="btn quiet">
            Load a key file
            <input
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={loadFile}
            />
          </label>
          {backend.mode === "demo"
            ? DEMO_SUPPLIERS.map((s) => (
                <button
                  key={s.name}
                  type="button"
                  className="btn quiet"
                  onClick={() => {
                    replaceKey(() => s, true);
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
            {backend.mode === "demo" ? " This is a demo invoice." : ""}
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
              download={`${backend.mode === "demo" ? "demo-" : ""}invoice-${signed.invoice.nonce.toString()}.json`}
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
                        acc.pay([signed], wallet, cosign ? wallet : undefined),
                      );
                  });
                }}
              >
                Submit as the agent
              </button>
            ) : null}
            {account && backend.mode === "demo" ? (
              <label className="check">
                <input
                  type="checkbox"
                  checked={cosign}
                  onChange={(e) => {
                    setCosign(e.target.checked);
                  }}
                />{" "}
                Also sign as the owner
              </label>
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
