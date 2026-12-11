import type { ReactNode } from "react";

export const AMOUNT_ERROR = "Enter a number in ADA, such as 2.5";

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
  const cls = ["field", wide ? "wide" : "", error ? "invalid" : ""]
    .filter((c) => c !== "")
    .join(" ");
  return (
    <label className={cls}>
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
      {error ? <span className="field-error">{error}</span> : null}
    </label>
  );
}

export function Card({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="card">
      <h2>{title}</h2>
      {children}
    </section>
  );
}
