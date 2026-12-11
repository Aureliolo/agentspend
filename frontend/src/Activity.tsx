import { buildFeed } from "./lib/feed";
import {
  formatAmount,
  formatTime,
  REASON_TEXT,
  supplierLabel,
} from "./lib/format";
import { useSession } from "./session";
import { Card } from "./ui";

export function Activity() {
  const { payments, attempts, state, backend, startedAt } = useSession();
  const name = (key: string) => supplierLabel(state?.suppliers, key);
  const feed = buildFeed(payments, attempts);
  return (
    <Card title="What the agent is doing">
      <p className="muted">
        {backend.mode === "demo"
          ? "No agent runs in demo mode. This lists the invoices you submitted as the agent in the Supplier tool tab, paid or refused, and why. Payments marked Seeded came with the demo account."
          : backend.readOnly
            ? "A snapshot of the chain taken when this site was built. Paid invoices come from the chain."
            : "Updates every few seconds. Paid invoices come from the chain. Refusals show why the rules said no."}
      </p>
      {feed.length === 0 ? (
        <p className="muted">Nothing yet.</p>
      ) : (
        <ol className="feed" aria-live="polite">
          {feed.map((item) => {
            const seeded =
              backend.mode === "demo" &&
              item.kind === "paid" &&
              item.time < startedAt;
            return (
              <li
                key={item.key}
                className={`feed-item ${item.kind}${seeded ? " seeded" : ""}`}
              >
                <span className="pill">
                  {seeded
                    ? "Seeded"
                    : item.kind === "paid"
                      ? "Paid"
                      : "Refused"}
                </span>
                {item.kind === "paid" ? (
                  <span>
                    {formatAmount(
                      item.payment.invoice.unit,
                      item.payment.invoice.amount,
                    )}{" "}
                    to {name(item.payment.invoice.supplier)}, invoice #
                    {item.payment.invoice.nonce.toString()}
                  </span>
                ) : (
                  <span>
                    {formatAmount(item.attempt.unit, item.attempt.amount)} for{" "}
                    {name(item.attempt.supplier)}, invoice #
                    {item.attempt.nonce.toString()}:{" "}
                    {item.attempt.reasons.map((r) => REASON_TEXT[r]).join(". ")}
                  </span>
                )}
                <time dateTime={new Date(item.time).toISOString()}>
                  {formatTime(item.time)}
                </time>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}
