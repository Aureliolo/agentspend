import type { KeyboardEvent } from "react";

/** A tab bar with the arrow-key behaviour of the ARIA pattern. The panel it controls is `${base}-panel-${id}`. */
export function Tabs<T extends string>({
  label,
  base,
  tabs,
  value,
  onChange,
}: {
  label: string;
  base: string;
  tabs: readonly (readonly [T, string])[];
  value: T;
  onChange: (next: T) => void;
}) {
  const move = (e: KeyboardEvent<HTMLButtonElement>) => {
    const at = tabs.findIndex(([id]) => id === value);
    const to =
      e.key === "ArrowRight"
        ? (at + 1) % tabs.length
        : e.key === "ArrowLeft"
          ? (at + tabs.length - 1) % tabs.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? tabs.length - 1
              : undefined;
    const next = to === undefined ? undefined : tabs[to]?.[0];
    if (next === undefined) return;
    e.preventDefault();
    onChange(next);
    document.getElementById(`${base}-tab-${next}`)?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className="tabs">
      {tabs.map(([id, text]) => (
        <button
          key={id}
          id={`${base}-tab-${id}`}
          type="button"
          role="tab"
          onKeyDown={move}
          aria-selected={value === id}
          aria-controls={value === id ? `${base}-panel-${id}` : undefined}
          tabIndex={value === id ? 0 : -1}
          className={value === id ? "tab on" : "tab"}
          onClick={() => {
            onChange(id);
          }}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** The props of the panel a Tabs bar controls. */
export const tabPanel = (base: string, id: string) =>
  ({
    role: "tabpanel",
    id: `${base}-panel-${id}`,
    "aria-labelledby": `${base}-tab-${id}`,
  }) as const;
