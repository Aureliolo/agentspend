import type { ReactNode } from "react";
import { utcTime } from "./lib/snapshot";
import { Brand, ThemeButton, type Theme } from "./theme";

export const VIEW_LABELS = {
  overview: "Overview",
  demo: "Agent demo",
  validators: "Validator check",
  bills: "Bills",
  suppliers: "Suppliers",
  activity: "Agent activity",
  settings: "Settings",
} as const;
export type View = keyof typeof VIEW_LABELS;

// Each icon is the inner markup of a 16 px stroke SVG.
const ICONS: Record<View, ReactNode> = {
  overview: <path d="M2 2h5v5H2zM9 2h5v3H9zM9 7h5v7H9zM2 9h5v5H2z" />,
  demo: <path d="M4 2.5v11l9-5.5z" />,
  validators: (
    <path d="M8 1.5 13.5 4v4c0 3-2.3 5.2-5.5 6.5C4.8 13.2 2.5 11 2.5 8V4zM5.5 8l2 2 3.5-4" />
  ),
  bills: (
    <path d="M3.5 1.5h9v13l-2-1.3-2.5 1.3-2.5-1.3-2 1.3zM6 5.5h4M6 8.5h4" />
  ),
  suppliers: (
    <path d="M2 13.5v-1a3 3 0 0 1 3-3h2a3 3 0 0 1 3 3v1M6 1.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM11.5 9.5a3 3 0 0 1 2.5 3v1M10.5 2a2.5 2.5 0 0 1 0 4.5" />
  ),
  activity: <path d="M1.5 8h3l2-5 3 10 2-5h3" />,
  settings: <path d="M2 4h12M2 8h12M2 12h12M10 2.5v3M5 6.5v3M11 10.5v3" />,
};

export type Mode =
  | { kind: "demo" }
  | { kind: "live" }
  | { kind: "snapshot"; readAt?: string | undefined };

function ModeBlock({
  mode,
  onSwitch,
  theme,
  toggleTheme,
}: {
  mode: Mode;
  onSwitch?: (() => void) | undefined;
  theme: Theme;
  toggleTheme: () => void;
}) {
  return (
    <div className="mode">
      <span className={mode.kind === "demo" ? "pill demo" : "pill"}>
        {mode.kind === "demo"
          ? "Demo mode"
          : mode.kind === "snapshot"
            ? "Preprod, read-only"
            : "Preprod"}
      </span>
      {mode.kind === "demo" ? (
        <p role="note" className="mode-note">
          Demo: the blockchain is simulated in your browser, so no account,
          payment or receipt exists on any chain.
        </p>
      ) : null}
      {mode.kind === "snapshot" ? (
        <p role="note" className="mode-note">
          Snapshot of the real preprod account, read at{" "}
          <strong>
            {mode.readAt ? utcTime(mode.readAt) : "an earlier time"}
          </strong>{" "}
          when this site was built. Nothing can be signed or submitted here.
        </p>
      ) : null}
      {onSwitch ? (
        <button type="button" className="link" onClick={onSwitch}>
          {mode.kind === "demo"
            ? "View the real preprod account (read-only snapshot)"
            : "Back to the demo"}
        </button>
      ) : null}
      <ThemeButton theme={theme} toggle={toggleTheme} />
    </div>
  );
}

/** The fixed left sidebar every view sits in. */
export function Frame({
  view,
  views,
  onSelect,
  mode,
  onSwitch,
  theme,
  toggleTheme,
  children,
}: {
  view: View;
  views: readonly View[];
  onSelect: (view: View) => void;
  mode: Mode;
  onSwitch?: (() => void) | undefined;
  theme: Theme;
  toggleTheme: () => void;
  children: ReactNode;
}) {
  return (
    <div className="app">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <aside className="sidebar">
        <Brand />
        <nav aria-label="Sections">
          {views.map((id) => (
            <button
              key={id}
              type="button"
              aria-current={view === id ? "page" : undefined}
              onClick={() => {
                onSelect(id);
              }}
            >
              <svg
                viewBox="0 0 16 16"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                {ICONS[id]}
              </svg>
              <span className="nav-label">{VIEW_LABELS[id]}</span>
            </button>
          ))}
        </nav>
        <ModeBlock
          mode={mode}
          onSwitch={onSwitch}
          theme={theme}
          toggleTheme={toggleTheme}
        />
      </aside>
      <div className="pane">{children}</div>
    </div>
  );
}

/** The slim top bar of a view: its title, the account status and its primary action. */
export function Page({
  title,
  status,
  action,
  children,
}: {
  title: string;
  status?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      <header className="bar">
        <h1>{title}</h1>
        {status}
        <span className="bar-gap" />
        {action}
      </header>
      <main id="main" className="page">
        {children}
      </main>
    </>
  );
}
