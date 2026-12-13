import { Fragment, useState, type SubmitEvent } from "react";
import {
  ABOVE_ZERO,
  ADA_ERROR,
  formatAda,
  formatSpan,
  parseAda,
  shortHex,
} from "./lib/format";
import { missingScripts, SCRIPT_LABELS, SCRIPT_NAMES } from "./lib/ref";
import { useSession } from "./session";
import { Card, Field } from "./ui";

export function Settings() {
  const {
    ref,
    state,
    act,
    actOn,
    busy,
    canSign,
    signHint,
    forget,
    backend,
    adopt,
  } = useSession();
  const demo = backend.mode === "demo";
  const readOnly = backend.readOnly === true;
  const [amount, setAmount] = useState("");
  if (!ref) return null;

  const missing = missingScripts(ref);
  const lovelace = parseAda(amount);
  const fundError =
    amount.trim() === ""
      ? undefined
      : lovelace === undefined
        ? amount.trim().startsWith("-")
          ? ABOVE_ZERO
          : ADA_ERROR
        : lovelace === 0n
          ? ABOVE_ZERO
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
    <div className="split">
      <div className="col">
        {readOnly ? null : (
          <Card title="Fund the account">
            <form className="inline-form" onSubmit={fund}>
              <Field
                label="Amount (ADA)"
                hint={
                  amount.trim() === ""
                    ? "Enter an amount"
                    : "Added to the account balance."
                }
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
          </Card>
        )}
        <Card title="Account">
          <p className="muted">
            The account address is{" "}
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
          {readOnly ? null : (
            <p className="muted">
              The account file lets you open this account again later.
            </p>
          )}
          {readOnly ? null : (
            <p className="row">
              <a
                className="btn"
                href={fileHref}
                download={`${demo ? "demo" : ref.network}-${ref.walletTokenName.slice(0, 8)}.json`}
              >
                Download account file
              </a>
              <button type="button" className="btn" onClick={forget}>
                Switch account
              </button>
            </p>
          )}
        </Card>
      </div>
      <div className="col">
        {state ? (
          <Card title="Limits">
            <dl className="facts">
              <dt>Network fee limit</dt>
              <dd>{formatAda(state.feeCap)} ADA</dd>
              <dt>Currency</dt>
              <dd>
                {[
                  "ADA",
                  ...state.allowedAssets.map((x) => shortHex(x, 6)),
                ].join(", ")}
              </dd>
              <dt>Period length</dt>
              <dd>{formatSpan(state.periodCap.periodMs)}</dd>
            </dl>
          </Card>
        ) : null}
        <Card title="Developer details">
          <details className="disclosure">
            <summary>Show script hashes and keys</summary>
            <dl className="facts">
              <dt>Account address</dt>
              <dd className="mono">{ref.walletAddress}</dd>
              <dt>Agent key (Ed25519)</dt>
              <dd className="mono">{shortHex(ref.agent, 6)}</dd>
            </dl>
            <h3>Reference scripts</h3>
            <p className="muted">
              The account's scripts are too big for one transaction, so each
              sits once in an output of its own that every transaction refers
              to.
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
        </Card>
      </div>
    </div>
  );
}
