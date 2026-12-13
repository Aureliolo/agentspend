import type { SupplierTerms } from "agentspend-off-chain";
import { cloneElement, isValidElement, useId, type ReactNode } from "react";
import { formatAmount, formatTime, invoiceUnit, utcStamp } from "./lib/format";

/** A moment in the viewer's time zone, with the UTC time on hover. */
export function Time({ ms }: { ms: number }) {
  return (
    <time dateTime={new Date(ms).toISOString()} title={utcStamp(ms)}>
      {formatTime(ms)}
    </time>
  );
}

export function CopyButton({ text, label }: { text: string; label: string }) {
  return (
    <button
      type="button"
      className="btn quiet copy"
      onClick={() => void navigator.clipboard.writeText(text)}
    >
      <svg
        viewBox="0 0 16 16"
        width="14"
        height="14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3" />
      </svg>
      <span className="sr-only">{label}</span>
    </button>
  );
}

/** The three limits the chain holds a supplier to, in the supplier's own asset. */
export function SupplierLimits({ terms }: { terms: SupplierTerms }) {
  const unit = invoiceUnit(terms);
  return (
    <dl className="facts limits">
      <dt>Max per invoice</dt>
      <dd>{formatAmount(unit, terms.maxPerInvoice)}</dd>
      <dt>Owner co-signs above</dt>
      <dd>{formatAmount(unit, terms.cosignAbove)}</dd>
      <dt>Max per period</dt>
      <dd>{formatAmount(unit, terms.maxPerPeriod)}</dd>
    </dl>
  );
}

export function Field({
  label,
  hint,
  error,
  wide,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | undefined;
  wide?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const cls = ["field", wide ? "wide" : "", error ? "invalid" : ""]
    .filter((c) => c !== "")
    .join(" ");
  const described = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""]
    .filter((c) => c !== "")
    .join(" ");
  // The hint and error sit outside the label, so the field's name stays its label.
  const control = isValidElement<Record<string, unknown>>(children)
    ? cloneElement(children, {
        "aria-invalid": error ? true : undefined,
        "aria-describedby": described === "" ? undefined : described,
      })
    : children;
  return (
    <div className={cls}>
      <label className="field-main">
        <span className="field-label">{label}</span>
        {control}
      </label>
      {hint ? (
        <span id={`${id}-hint`} className="field-hint">
          {hint}
        </span>
      ) : null}
      {error ? (
        <span id={`${id}-error`} className="field-error">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export function Card({
  title,
  action,
  className,
  children,
}: {
  title: string;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={className ? `card ${className}` : "card"}>
      <header className="card-head">
        <h2>{title}</h2>
        {action}
      </header>
      <div className="card-body">{children}</div>
    </section>
  );
}
