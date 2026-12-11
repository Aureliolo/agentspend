import { cloneElement, isValidElement, useId, type ReactNode } from "react";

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
