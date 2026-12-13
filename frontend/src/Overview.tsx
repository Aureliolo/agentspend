import { useState } from "react";
import { FeedList } from "./Activity";
import {
  formatAda,
  formatAmount,
  formatSpan,
  invoiceUnit,
  spentInPeriod,
  supplierLabel,
} from "./lib/format";
import { billStatus, buildFeed } from "./lib/feed";
import { useSession } from "./session";
import { Card, Time } from "./ui";

/** The one action of the Overview: stops the agent paying, or lets it pay again. */
export function FreezeButton() {
  const { state, actOn, busy, canSign, signHint, backend } = useSession();
  if (!state || backend.readOnly) return null;
  return (
    <button
      type="button"
      className={state.frozen ? "btn primary" : "btn danger-outline"}
      disabled={busy || !canSign}
      title={signHint}
      onClick={() => {
        void actOn(
          state.frozen ? "Unfreeze" : "Freeze",
          (wallet, account) =>
            state.frozen ? account.unfreeze(wallet) : account.freeze(wallet),
          state.frozen ? "Account unfrozen" : "Account frozen",
        );
      }}
    >
      {state.frozen ? "Unfreeze account" : "Freeze account"}
    </button>
  );
}

export function Overview({ onViewAll }: { onViewAll: () => void }) {
  const { state, ref, loadFailed, forget, backend, payments, attempts } =
    useSession();
  const demo = backend.mode === "demo";
  const readOnly = backend.readOnly === true;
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
  const waiting = buildFeed(payments, attempts).filter(
    (i) => billStatus(i) === "cosign",
  ).length;
  // A snapshot is fixed at build time, so its period may be over by the time it is read.
  const periodOver = readOnly && cap.periodEnd <= now;
  const spent = periodOver ? 0n : cap.spentThisPeriod;
  const pct =
    cap.maxLovelace === 0n ? 0 : Number((spent * 100n) / cap.maxLovelace);

  return (
    <div className="view">
      <p className="lede">
        {state.frozen
          ? readOnly
            ? "The chain refuses every payment while the account is frozen."
            : `${demo ? "The demo account" : "The chain"} refuses every payment until you unfreeze.`
          : "The agent can pay approved suppliers, up to the limits shown here."}
      </p>
      <div className="tiles">
        <section className="tile" aria-label="Balance">
          <h2>Balance</h2>
          {state.balance.length === 0 ? (
            <p className="muted">Empty</p>
          ) : (
            <ul className="plain">
              {state.balance.map((b) => (
                <li key={b.unit} className="stat">
                  {formatAmount(b.unit, b.quantity, 2)}
                </li>
              ))}
            </ul>
          )}
          <p className="muted">
            Available to the agent this period:{" "}
            {formatAda(
              cap.maxLovelace > spent ? cap.maxLovelace - spent : 0n,
              2,
            )}{" "}
            ADA
          </p>
        </section>
        <section className="tile" aria-label="Spent this period">
          <h2>Spent this period</h2>
          <p className="stat">
            {formatAda(spent, 2)}{" "}
            <span className="of">of {formatAda(cap.maxLovelace, 2)} ADA</span>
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
            {periodOver ? (
              <>
                The period read at build time ended <Time ms={cap.periodEnd} />.
                A new one is open.
              </>
            ) : (
              <>
                Period: {formatSpan(cap.periodMs)}. Resets{" "}
                <Time ms={cap.periodEnd} />
              </>
            )}
          </p>
        </section>
        <section className="tile" aria-label="Waiting for your approval">
          <h2>Waiting for your approval</h2>
          <p className="stat">{waiting}</p>
          <p className="muted">
            {waiting === 0
              ? "Nothing needs your co-signature."
              : "Bills above a supplier's co-sign limit."}
          </p>
        </section>
      </div>
      <div className="split">
        <Card
          title="Recent activity"
          className="fill"
          action={
            <button type="button" className="link" onClick={onViewAll}>
              View all
            </button>
          }
        >
          <FeedList limit={5} />
        </Card>
        <Card title="Spend by supplier this period" className="fill">
          {state.suppliers.length === 0 ? (
            <p className="muted">No approved suppliers.</p>
          ) : (
            <table className="grid-table">
              <caption className="sr-only">
                Spend and caps per supplier this period
              </caption>
              <thead>
                <tr>
                  <th scope="col">Supplier</th>
                  <th scope="col" className="num">
                    Per invoice
                  </th>
                  <th scope="col" className="num">
                    Co-sign above
                  </th>
                  <th scope="col">This period</th>
                </tr>
              </thead>
              <tbody>
                {state.suppliers.map((t) => {
                  const unit = invoiceUnit(t);
                  const used = spentInPeriod(t, cap.periodMs, now, periodOver);
                  const share =
                    t.maxPerPeriod === 0n
                      ? 0
                      : Math.min(Number((used * 100n) / t.maxPerPeriod), 100);
                  return (
                    <tr key={t.supplier}>
                      <td>{supplierLabel(state.suppliers, t.supplier)}</td>
                      <td className="num">
                        {formatAmount(unit, t.maxPerInvoice)}
                      </td>
                      <td className="num">
                        {formatAmount(unit, t.cosignAbove)}
                      </td>
                      <td>
                        <span className="muted">
                          {formatAmount(unit, used)} of{" "}
                          {formatAmount(unit, t.maxPerPeriod)}
                        </span>
                        <div className="meter" aria-hidden="true">
                          <div style={{ width: `${share.toString()}%` }} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    </div>
  );
}
