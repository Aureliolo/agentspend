import { ed25519 } from "@noble/curves/ed25519.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  newSupplierKey,
  signInvoice,
  type CheckResult,
  type SignedInvoice,
} from "agentspend-off-chain";
import { deserializeAddress } from "@meshsdk/core";
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type SubmitEvent,
} from "react";
import { DEMO_PAYEE, DEMO_SUPPLIERS, demoInvoice } from "./lib/fake";
import {
  ABOVE_ZERO,
  formatAmount,
  formatTime,
  invoiceUnit,
  parseAmount,
  parseAsset,
  REASON_TEXT,
  shortHex,
  signedInvoiceJson,
  supplierLabel,
  withoutCosignHint,
} from "./lib/format";
import { message, useKept, useSession } from "./session";
import { Card, Field, SupplierLimits } from "./ui";

const WEEK_MS = 7 * 86_400_000;

// A module-level clock read, so the render-purity lint sees an event handler's time, not render's.
const stamp = (): number => Date.now();

function isAddress(text: string): boolean {
  // Stake and other non-payment addresses also deserialize but cannot receive outputs.
  if (!text.startsWith("addr")) return false;
  try {
    deserializeAddress(text);
    return true;
  } catch {
    return false;
  }
}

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

export type Scenario = "valid" | "over" | "again" | "stranger";

const SCENARIOS: [Scenario, string][] = [
  ["valid", "Valid invoice, 50 ADA"],
  ["over", "Over the cap, 700 ADA"],
  ["again", "Same invoice twice"],
  ["stranger", "Unknown supplier"],
];

export function SupplierTool({ keys }: { keys: KeyHolder }) {
  const { backend, account, ref, state, recordRefusal, actOn, busy, notice } =
    useSession();
  const { pair } = keys;
  const [f, setF] = useKept(
    `invoice.form.${ref?.walletTokenName ?? ""}`,
    () => ({
      account: ref ? ref.walletScriptHash + ref.walletTokenName : "",
      payee: backend.mode === "demo" ? DEMO_PAYEE : "",
      asset: "",
      amount: "",
      nonce: "1",
      due: localInput(Date.now() + WEEK_MS),
      description: "",
    }),
  );
  const [signed, setSigned] = useKept<SignedInvoice | undefined>(
    `invoice.signed.${ref?.walletTokenName ?? ""}`,
    () => undefined,
  );
  const [paid, setPaid] = useKept<string | undefined>(
    `invoice.paid.${ref?.walletTokenName ?? ""}`,
    () => undefined,
  );
  const [verdict, setVerdict] = useState<CheckResult>();
  const [submitted, setSubmitted] = useState(false);
  const [keyNote, setKeyNote] = useState<string>();
  const [error, setError] = useState<string>();
  const [cosign, setCosign] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    // Submit pays only what was signed, so any edit asks for a fresh signature.
    setSigned(undefined);
    setF({ ...f, [k]: e.target.value });
  };

  // The next honest invoice number follows the account, after a payment and on every visit.
  const lastNonce =
    state?.suppliers.find((s) => s.supplier === pair?.publicKey)?.lastNonce ??
    0n;
  const nextNonce = (lastNonce + 1n).toString();
  const follow = `${pair?.publicKey ?? ""}:${nextNonce}`;
  const [followed, setFollowed] = useState("");
  if (followed !== follow) {
    setFollowed(follow);
    setF((prev) => ({ ...prev, nonce: nextNonce }));
  }

  const keep = (p: KeyPair, saved: boolean, note: string) => {
    keys.set(p, saved);
    setSigned(undefined);
    setPaid(undefined);
    setVerdict(undefined);
    setSubmitted(false);
    setError(undefined);
    setKeyNote(note);
  };

  const sign = (e: SubmitEvent) => {
    e.preventDefault();
    // A failed sign must leave nothing to submit that the form no longer shows.
    setSigned(undefined);
    setVerdict(undefined);
    setSubmitted(false);
    setPaid(undefined);
    if (!pair) {
      setError(
        backend.mode === "demo"
          ? "Pick a demo supplier or generate a key first."
          : "Generate a key first.",
      );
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
      setError(
        amount === 0n || f.amount.trim() === ""
          ? ABOVE_ZERO
          : unit.policy === ""
            ? "Write the amount in ADA as a plain number with up to 6 decimals, such as 2.5"
            : "Write the amount as a whole number of units",
      );
      return;
    }
    if (!/^\d+$/.test(f.nonce)) {
      setError("The invoice number must be a whole number");
      return;
    }
    if (!isAddress(f.payee.trim())) {
      setError("Pay to is not a valid address");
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

  /** A check only looks. Submitting is what the agent does, so only that logs a refusal. */
  const test = async (
    submitting: boolean,
    inv: SignedInvoice | undefined = signed,
  ): Promise<CheckResult | undefined> => {
    if (!inv || !account) return undefined;
    try {
      const checked = await account.check([inv]);
      // The owner's signature answers the co-sign rule, as in the fake account's pay.
      const result: CheckResult = {
        ...checked,
        perInvoice: checked.perInvoice.map((p) => {
          const reasons = withoutCosignHint(p.reasons, cosign);
          return { ...p, reasons, ok: reasons.length === 0 };
        }),
      };
      result.ok = result.perInvoice.every((p) => p.ok);
      setVerdict(result);
      // A check after a refused submission is still that refusal, so Submit stays off.
      setSubmitted(submitting || (submitted && !result.ok));
      const refused = result.perInvoice[0];
      if (submitting && refused && !refused.ok) {
        recordRefusal({
          id: `demo-${stamp().toString()}`,
          time: stamp(),
          supplier: inv.invoice.supplier,
          nonce: inv.invoice.nonce,
          amount: inv.invoice.amount,
          unit: invoiceUnit(inv.invoice),
          reasons: refused.reasons,
        });
      }
      return result;
    } catch (e) {
      setError(message(e));
      return undefined;
    }
  };

  const replaceKey = (
    make: () => KeyPair,
    saved: boolean,
    note: string,
    ask = true,
  ) => {
    if (
      ask &&
      pair &&
      !keys.saved &&
      !window.confirm(
        "The current key has not been downloaded. If you replace it, it is lost for good. Replace it anyway?",
      )
    ) {
      setKeyNote("Kept your current key.");
      return;
    }
    keep(make(), saved, note);
  };

  const loadFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    void file
      .text()
      .then((text) => {
        replaceKey(() => parseKeyFile(text), true, "Loaded the key file.");
      })
      .catch((err: unknown) => {
        setError(message(err));
      });
  };

  const json = signed ? signedInvoiceJson(signed) : "";
  const terms = state?.suppliers.find((s) => s.supplier === pair?.publicKey);
  const known = terms !== undefined;

  // A refused submission stays refused until the invoice or the signers change.
  const refusedSubmit = submitted && verdict !== undefined && !verdict.ok;

  const pay = async (inv: SignedInvoice | undefined = signed) => {
    if (!inv) return;
    setPaid(undefined);
    await test(true, inv).then(async (r) => {
      if (!r?.ok) return;
      const ok = await actOn("Pay invoice", (wallet, acc) =>
        acc.pay([inv], wallet, cosign ? wallet : undefined),
      );
      if (ok) {
        setVerdict(undefined);
        setSubmitted(false);
        setPaid(
          `Paid ${formatAmount(invoiceUnit(inv.invoice), inv.invoice.amount)} to ${supplierLabel(state?.suppliers, inv.invoice.supplier)}, invoice #${inv.invoice.nonce.toString()}. See it under Payments and Agent activity.`,
        );
      }
    });
  };

  const scenario = async (kind: Scenario) => {
    const [northwind] = DEMO_SUPPLIERS;
    const key = kind === "stranger" ? newSupplierKey() : northwind;
    if (!key || !ref) return;
    keys.set(key, true);
    setPaid(undefined);
    setVerdict(undefined);
    setSubmitted(false);
    setError(undefined);
    const last =
      state?.suppliers.find((t) => t.supplier === key.publicKey)?.lastNonce ??
      0n;
    const bill = (nonce: bigint, ada: bigint) =>
      demoInvoice(ref, key, nonce, ada);
    // A replay needs an earlier paid invoice to repeat, so a fresh account pays one first.
    if (kind === "again" && last === 0n) {
      const first = bill(1n, 50n);
      setSigned(first);
      await pay(first);
    }
    const inv =
      kind === "again"
        ? bill(last === 0n ? 1n : last, 50n)
        : bill(last + 1n, kind === "over" ? 700n : 50n);
    setSigned(inv);
    await pay(inv);
  };

  const result = useRef<HTMLDivElement>(null);
  useEffect(() => {
    result.current?.scrollIntoView({ block: "center" });
    result.current?.focus();
  }, [verdict, paid]);

  return (
    <div className="stack">
      {backend.mode === "demo" ? (
        <Card title="Try the agent">
          <p className="muted">
            One press signs an invoice as a demo supplier and has the agent try
            to pay it. The account answers below.
          </p>
          <div className="row">
            {SCENARIOS.map(([kind, label]) => (
              <button
                key={kind}
                type="button"
                className={kind === "valid" ? "btn primary" : "btn"}
                disabled={busy}
                onClick={() => void scenario(kind)}
              >
                {label}
              </button>
            ))}
          </div>
        </Card>
      ) : null}
      {backend.mode === "demo" ? (
        <>
          {paid !== undefined ? (
            <div
              role="status"
              className="verdict ok"
              ref={result}
              tabIndex={-1}
            >
              <p className="verdict-title">Paid</p>
              {paid}
            </div>
          ) : null}
          {paid !== undefined && signed ? (
            <p>
              <button
                type="button"
                className="btn"
                onClick={() => void test(true)}
              >
                Submit the same invoice again (an attack)
              </button>
            </p>
          ) : null}
          {verdict ? (
            <div
              role="status"
              className={verdict.ok ? "verdict ok" : "verdict no"}
              ref={result}
              tabIndex={-1}
            >
              <p className="verdict-title">
                {verdict.ok
                  ? "Accepted"
                  : submitted
                    ? "Refused"
                    : "Would be refused"}
              </p>
              {verdict.ok ? (
                "The account would accept this invoice."
              ) : (
                <>
                  <p>
                    The account {submitted ? "refused" : "would refuse"} this
                    invoice:
                  </p>
                  <ul>
                    {verdict.perInvoice
                      .flatMap((p) => p.reasons)
                      .filter(
                        (r) =>
                          submitted || !cosign || r !== "needs-owner-cosign",
                      )
                      .map((r) => (
                        <li key={r}>{REASON_TEXT[r]}</li>
                      ))}
                  </ul>
                </>
              )}
            </div>
          ) : null}
        </>
      ) : null}
      <details className="advanced" open={backend.mode !== "demo" || undefined}>
        {backend.mode === "demo" ? (
          <summary>Advanced: sign by hand</summary>
        ) : null}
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
                replaceKey(
                  newSupplierKey,
                  false,
                  "Made a new key. Download it to keep it.",
                );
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
            <label className="btn">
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
                    className="btn"
                    onClick={() => {
                      replaceKey(
                        () => s,
                        true,
                        `Using demo supplier ${s.name}.`,
                        false,
                      );
                    }}
                  >
                    Use demo supplier {s.name}
                  </button>
                ))
              : null}
          </div>
          {keyNote ? (
            <p role="status" className="muted">
              {keyNote}
            </p>
          ) : null}
          {terms ? <SupplierLimits terms={terms} /> : null}
          {pair && state && !known ? (
            <p className="muted">
              This key is not on the account's approved list yet.
            </p>
          ) : null}
        </Card>

        <Card title="Write an invoice">
          <form className="form" onSubmit={sign}>
            <div className="grid">
              <Field label="Account id" wide>
                <input
                  className="mono"
                  value={f.account}
                  onChange={set("account")}
                />
              </Field>
              <Field label="Pay to (address)" wide>
                <input
                  className="mono"
                  value={f.payee}
                  onChange={set("payee")}
                />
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
                <input
                  className="mono"
                  value={f.asset}
                  onChange={set("asset")}
                />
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
      </details>

      {signed ? (
        <Card title="Signed invoice">
          <article className="invoice-doc" aria-label="Invoice">
            <p className="eyebrow">
              Invoice #{signed.invoice.nonce.toString()}
              {backend.mode === "demo" ? " (demo)" : ""}
            </p>
            <p className="doc-amount">
              {formatAmount(invoiceUnit(signed.invoice), signed.invoice.amount)}
            </p>
            <dl className="facts">
              <dt>From</dt>
              <dd>
                {supplierLabel(state?.suppliers, signed.invoice.supplier)}
              </dd>
              <dt>Payable until</dt>
              <dd>{formatTime(signed.invoice.due)}</dd>
              <dt>Pay to</dt>
              <dd className="mono">{shortHex(signed.invoice.payee, 14)}</dd>
            </dl>
            <p className="muted">
              Signed with key {shortHex(signed.invoice.supplier, 6)}.
              {backend.mode === "demo" ? "" : " Send this to the agent."}
            </p>
          </article>
          <details>
            <summary>Show raw invoice</summary>
            <textarea
              className="mono"
              readOnly
              rows={12}
              value={json}
              aria-label="Signed invoice JSON"
            />
          </details>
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
          </div>
        </Card>
      ) : null}

      {account && (backend.mode !== "demo" || signed) ? (
        <Card
          title={
            backend.mode === "demo"
              ? "The agent pays the invoice"
              : "Check against the account"
          }
        >
          {signed ? null : (
            <p className="muted">Sign an invoice above first.</p>
          )}
          <div className="row">
            <button
              type="button"
              className="btn"
              disabled={!signed}
              onClick={() => void test(false)}
            >
              Check against the account
            </button>
            {backend.mode === "demo" ? (
              <button
                type="button"
                className={refusedSubmit ? "btn" : "btn primary"}
                disabled={
                  busy || !signed || paid !== undefined || refusedSubmit
                }
                onClick={() => void pay()}
              >
                Submit as the agent
              </button>
            ) : null}
            {backend.mode === "demo" ? (
              <label className="check">
                <input
                  type="checkbox"
                  checked={cosign}
                  onChange={(e) => {
                    setCosign(e.target.checked);
                    // Only a verdict the owner's signature can change is dropped: a freeze or cap reason beside the co-sign one keeps it.
                    setVerdict((v) =>
                      v &&
                      !v.ok &&
                      !v.perInvoice.every(
                        (p) =>
                          p.reasons.length > 0 &&
                          p.reasons.every((r) => r === "needs-owner-cosign"),
                      )
                        ? v
                        : undefined,
                    );
                  }}
                />{" "}
                Also sign as the owner (needed above the co-sign limit)
              </label>
            ) : null}
          </div>
          {backend.mode === "demo" ? null : (
            <>
              {paid !== undefined ? (
                <div
                  role="status"
                  className="verdict ok"
                  ref={result}
                  tabIndex={-1}
                >
                  <p className="verdict-title">Paid</p>
                  {paid}
                </div>
              ) : null}
              {paid !== undefined && signed ? (
                <p>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void test(true)}
                  >
                    Submit the same invoice again (an attack)
                  </button>
                </p>
              ) : null}
              {verdict ? (
                <div
                  role="status"
                  className={verdict.ok ? "verdict ok" : "verdict no"}
                  ref={result}
                  tabIndex={-1}
                >
                  <p className="verdict-title">
                    {verdict.ok
                      ? "Accepted"
                      : submitted
                        ? "Refused"
                        : "Would be refused"}
                  </p>
                  {verdict.ok ? (
                    "The account would accept this invoice."
                  ) : (
                    <>
                      <p>
                        The account {submitted ? "refused" : "would refuse"}{" "}
                        this invoice:
                      </p>
                      <ul>
                        {verdict.perInvoice
                          .flatMap((p) => p.reasons)
                          .map((r) => (
                            <li key={r}>{REASON_TEXT[r]}</li>
                          ))}
                      </ul>
                    </>
                  )}
                </div>
              ) : null}
            </>
          )}
          {notice?.kind === "error" ? (
            <p role="alert" className="error">
              {notice.text}
            </p>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
