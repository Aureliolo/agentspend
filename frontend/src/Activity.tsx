import { buildFeed } from "./lib/feed";
import { formatAmount, REASON_TEXT, supplierLabel } from "./lib/format";
import { useSession } from "./session";
import { Card } from "./ui";

export function Activity() {
  const { payments, attempts, state, backend } = useSession();
  const name = (key: string) => supplierLabel(state?.suppliers, key);
  const feed = buildFeed(payments, attempts);
  return (
    <Card title="What the agent is doing">
      <p className="muted">
        Updates every few seconds. Paid invoices come from{" "}
        {backend.mode === "demo" ? "the demo account" : "the chain"}. Refusals
        show why the rules said no.
      </p>
      {feed.length === 0 ? (
        <p className="muted">Nothing yet.</p>
      ) : (
        <ol className="feed" aria-live="polite">
          {feed.map((item) => (
            <li key={item.key} className={`feed-item ${item.kind}`}>
              <span className="pill">
                {item.kind === "paid" ? "Paid" : "Refused"}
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
                {new Date(item.time).toLocaleTimeString()}
              </time>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}
