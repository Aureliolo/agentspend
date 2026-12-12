import { Fragment, useState, type ReactNode, type SubmitEvent } from "react";
import { missingScripts, SCRIPT_LABELS, SCRIPT_NAMES } from "./lib/ref";
import {
  formatAda,
  formatAmount,
  formatTime,
  invoiceUnit,
  supplierLabel,
  ADA_ERROR,
  parseAda,
  shortHex,
} from "./lib/format";
import { useSession } from "./session";
import { Card, Field } from "./ui";

export function Overview({
  guide,
  onWatch,
}: {
  guide?: ReactNode;
  onWatch?: (() => void) | undefined;
}) {
  const {
    state,
    ref,
    act,
    actOn,
    busy,
    canSign,
    signHint,
    loadFailed,
    forget,
    backend,
    adopt,
    attempts,
  } = useSession();
  const demo = backend.mode === "demo";
  const readOnly = backend.readOnly === true;
  const [amount, setAmount] = useState("");
  const [now] = useState(Date.now);
  if (!state || !ref)
    return loadFailed ? (
      <p>
        <button type="button" className="btn quiet" onClick={forget}>
          Switch account
        </button>
      </p>
    ) : (
      <p role="status">
        {demo
          ? "Loading the demo account…"
          : "Reading the account from the chain…"}
      </p>
    );

  const { periodCap: cap } = state;
  // A snapshot is fixed at build time, so its period may be over by the time it is read.
  const periodOver = readOnly && cap.periodEnd <= now;
  const spent = periodOver ? 0n : cap.spentThisPeriod;
  const missing = missingScripts(ref);
  const pct =
    cap.maxLovelace === 0n ? 0 : Number((spent * 100n) / cap.maxLovelace);
  const lovelace = parseAda(amount);
  const fundError =
    amount.trim() === ""
      ? undefined
      : lovelace === undefined
        ? amount.trim().startsWith("-")
          ? "Enter an amount above 0."
          : ADA_ERROR
        : lovelace === 0n
          ? "Enter an amount above zero"
          : undefined;
  const fund = (e: SubmitEvent) => {
    e.preventDefault();
    if (lovelace === undefined || lovelace === 0n) return;
    void actOn("Fund account", (wallet, account) =>
      account.fund([{ unit: "lovelace", quantity: lovelace }], wallet),
    ).then((ok) => {
      if (ok) setAmount("");
    });
  };
  const fileHref = `data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(ref, null, 2))}`;

  return (
    <div className="stack">
      <section className="hero" aria-label="What AgentSpend is">
        <h1 className="headline">
          Your agent pays approved suppliers. Within limits. You can freeze it.
        </h1>
        <p className="lead">
          A spending account for an AI agent. It can pay only invoices that
          approved suppliers signed, and the rules sit in the contract, not in
          the agent.
        </p>
        {onWatch ? (
          <div className="row">
            <button type="button" className="btn primary big" onClick={onWatch}>
              Watch the agent get refused
            </button>
          </div>
        ) : null}
      </section>
      <section
        className={state.frozen ? "banner frozen" : "banner live"}
        aria-label="Account status"
        id="account-status"
      >
        <div>
          <p className="eyebrow">{state.frozen ? "Frozen" : "Active"}</p>
          <p className="banner-text">
            {state.frozen
              ? readOnly
                ? "The chain refuses every payment while the account is frozen."
                : `${demo ? "The demo account" : "The chain"} refuses every payment until you unfreeze.`
              : "The agent can pay approved suppliers within the limits below."}
          </p>
        </div>
        {readOnly ? null : (
          <button
            type="button"
            className={state.frozen ? "btn big" : "btn big danger-outline"}
            disabled={busy || !canSign}
            title={signHint}
            onClick={() => {
              void actOn(
                state.frozen ? "Unfreeze" : "Freeze",
                (wallet, account) =>
                  state.frozen
                    ? account.unfreeze(wallet)
                    : account.freeze(wallet),
              );
            }}
          >
            {state.frozen ? "Unfreeze account" : "Freeze account"}
          </button>
        )}
      </section>

      <div className="grid cards">
        <Card title="Balance">
          {state.balance.length === 0 ? (
            <p className="muted">Empty</p>
          ) : (
            <ul className="plain">
              {state.balance.map((b) => (
                <li key={b.unit} className="big-number">
                  {formatAmount(b.unit, b.quantity)}
                </li>
              ))}
            </ul>
          )}
          <p className="muted">
            Available to the agent this period:{" "}
            {formatAda(cap.maxLovelace > spent ? cap.maxLovelace - spent : 0n)}{" "}
            ADA
          </p>
        </Card>
        <Card title="Spent this period">
          <p className="big-number">
            {formatAda(spent)}{" "}
            <span className="muted">of {formatAda(cap.maxLovelace)} ADA</span>
          </p>
          <div
            className="meter"
            role="meter"
            aria-label="Spent this period"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(pct, 100)}
          >
            <div style={{ width: `${Math.min(pct, 100).toString()}%` }} />
          </div>
          <p className="muted">
            {periodOver
              ? `The period read at build time ended ${formatTime(cap.periodEnd)}. A new one is open.`
              : `Resets ${formatTime(cap.periodEnd)}`}
          </p>
        </Card>
        <Card title="Rules">
          <dl className="facts">
            <dt>Fee cap</dt>
            <dd>{formatAda(state.feeCap)} ADA</dd>
            <dt>Allowed assets</dt>
            <dd>
              {["ADA", ...state.allowedAssets.map((a) => shortHex(a, 6))].join(
                ", ",
              )}
            </dd>
          </dl>
        </Card>
      </div>
      {guide}

      {state.suppliers.length > 0 ? (
        <Card title="Spend by supplier this period">
          <ul className="plain usage">
            {state.suppliers.map((t) => {
              const unit = invoiceUnit(t);
              const used =
                !periodOver &&
                t.period === BigInt(Math.floor(now / cap.periodMs))
                  ? t.spentInPeriod
                  : 0n;
              const share =
                t.maxPerPeriod === 0n
                  ? 0
                  : Math.min(Number((used * 100n) / t.maxPerPeriod), 100);
              return (
                <li key={t.supplier}>
                  <span className="usage-name">
                    {supplierLabel(state.suppliers, t.supplier)}
                  </span>
                  <span className="muted">
                    {formatAmount(unit, used)} of{" "}
                    {formatAmount(unit, t.maxPerPeriod)}
                  </span>
                  <div className="meter" aria-hidden="true">
                    <div style={{ width: `${share.toString()}%` }} />
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="muted">
            Refused attempts so far: {attempts.length.toString()}
          </p>
        </Card>
      ) : null}

      {readOnly ? null : (
        <Card title="Fund the account">
          <form className="inline-form" onSubmit={fund}>
            <Field
              label="Amount (ADA)"
              hint="Added to the account balance."
              error={fundError}
            >
              <input
                inputMode="decimal"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                }}
              />
            </Field>
            <button
              className="btn primary"
              type="submit"
              disabled={
                busy || !canSign || lovelace === undefined || lovelace === 0n
              }
              title={signHint}
            >
              Fund account
            </button>
          </form>
          <p className="muted">
            Address{" "}
            <span className="mono">{shortHex(ref.walletAddress, 14)}</span>{" "}
            <button
              type="button"
              className="link"
              onClick={() =>
                void navigator.clipboard.writeText(ref.walletAddress)
              }
            >
              Copy
            </button>
          </p>
        </Card>
      )}

      <details className="card tech">
        <summary>Technical details</summary>
        <dl className="facts">
          <dt>Account address</dt>
          <dd className="mono">{ref.walletAddress}</dd>
          <dt>Agent key</dt>
          <dd className="mono">{shortHex(ref.agent, 6)}</dd>
        </dl>
        <h3>Reference scripts</h3>
        <p className="muted">
          The account's scripts are too big for one transaction, so each sits
          once in an output of its own that every transaction refers to.
          {demo ? " Demo mode only pretends to place them." : ""}
        </p>
        <dl className="facts">
          {SCRIPT_NAMES.map((n) => {
            const at = ref.refScripts[n];
            return (
              <Fragment key={n}>
                <dt>{SCRIPT_LABELS[n]}</dt>
                <dd className="mono">
                  {at
                    ? `${shortHex(at.txHash, 6)}#${at.outputIndex.toString()}`
                    : "not deployed"}
                </dd>
              </Fragment>
            );
          })}
        </dl>
        {missing.length > 0 && !readOnly ? (
          <button
            type="button"
            className="btn"
            disabled={busy || !canSign}
            title={signHint}
            onClick={() => {
              void act("Deploy reference scripts", async (wallet) => {
                const done = await backend.deploy(ref, wallet);
                adopt(done.ref);
              });
            }}
          >
            Deploy the {missing.length.toString()} missing{" "}
            {missing.length === 1 ? "script" : "scripts"}
          </button>
        ) : null}
      </details>

      <p className="row">
        {readOnly ? null : (
          <a
            className="btn quiet"
            href={fileHref}
            download={`${demo ? "demo" : ref.network}-${ref.walletTokenName.slice(0, 8)}.json`}
          >
            Download account file
          </a>
        )}
        {readOnly ? null : (
          <button type="button" className="btn quiet" onClick={forget}>
            Switch account
          </button>
        )}
      </p>
    </div>
  );
}
