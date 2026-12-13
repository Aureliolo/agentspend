import { useEffect, useRef, type ReactNode } from "react";
import { utcTime } from "./lib/snapshot";
import { Brand, ThemeButton, type Theme } from "./theme";

export const VIEW_LABELS = {
  overview: "Overview",
  bills: "Bills",
  suppliers: "Suppliers",
  settings: "Settings",
  demo: "Agent demo",
} as const;
export type View = keyof typeof VIEW_LABELS;

/** The pages of an account, in sidebar order. */
export const ACCOUNT_VIEWS: readonly View[] = [
  "overview",
  "bills",
  "suppliers",
  "settings",
];
/** The pages that need an open account. */
export const OWNER_VIEWS: readonly View[] = ["suppliers", "settings"];
/** The demo's own page, which runs before any account is loaded. */
export const TRY_VIEWS: readonly View[] = ["demo"];

// Each icon is the inner markup of a 16 px stroke SVG.
const ICONS: Record<View, ReactNode> = {
  overview: <path d="M2 2h5v5H2zM9 2h5v3H9zM9 7h5v7H9zM2 9h5v5H2z" />,
  demo: <path d="M4 2.5v11l9-5.5z" />,
  bills: (
    <path d="M3.5 1.5h9v13l-2-1.3-2.5 1.3-2.5-1.3-2 1.3zM6 5.5h4M6 8.5h4" />
  ),
  suppliers: (
    <path d="M2 13.5v-1a3 3 0 0 1 3-3h2a3 3 0 0 1 3 3v1M6 1.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM11.5 9.5a3 3 0 0 1 2.5 3v1M10.5 2a2.5 2.5 0 0 1 0 4.5" />
  ),
  settings: <path d="M2 4h12M2 8h12M2 12h12M10 2.5v3M5 6.5v3M11 10.5v3" />,
};

export type Mode =
  | { kind: "demo" }
  | { kind: "live" }
  | { kind: "snapshot"; readAt?: string | undefined };

function NavButton({
  id,
  view,
  onSelect,
}: {
  id: View;
  view: View;
  onSelect: (view: View) => void;
}) {
  return (
    <button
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
  );
}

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
  const connectHref = document
    .querySelector('meta[name="agent-connect"]')
    ?.getAttribute("content");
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
      {connectHref ? (
        <a className="link" href={connectHref}>
          Connect an agent to this demo
        </a>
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
  tryViews = [],
  onSelect,
  mode,
  onSwitch,
  theme,
  toggleTheme,
  frozen,
  children,
}: {
  view: View;
  views: readonly View[];
  /** The demo's own page, set apart at the foot of the list. */
  tryViews?: readonly View[];
  onSelect: (view: View) => void;
  mode: Mode;
  onSwitch?: (() => void) | undefined;
  theme: Theme;
  toggleTheme: () => void;
  /** The account's state once it is read, shown once here and not on every page. */
  frozen?: boolean | undefined;
  children: ReactNode;
}) {
  const main = useRef<HTMLElement>(null);
  const shown = useRef(view);
  // A move between views puts keyboard and screen-reader users at the top of the new page.
  useEffect(() => {
    if (shown.current === view) return;
    shown.current = view;
    main.current?.focus({ preventScroll: true });
  }, [view]);
  return (
    <div className="app">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <aside className="sidebar">
        <Brand />
        {frozen === undefined ? null : (
          <span
            className={
              frozen
                ? "pill frozen account-status"
                : "pill active account-status"
            }
          >
            {frozen ? "Frozen" : "Active"}
          </span>
        )}
        <nav aria-label="Sections">
          {views.map((id) => (
            <NavButton key={id} id={id} view={view} onSelect={onSelect} />
          ))}
          {tryViews.length > 0 ? (
            <div className="nav-try">
              <p className="nav-group">Try it</p>
              {tryViews.map((id) => (
                <NavButton key={id} id={id} view={view} onSelect={onSelect} />
              ))}
            </div>
          ) : null}
        </nav>
        <ModeBlock
          mode={mode}
          onSwitch={onSwitch}
          theme={theme}
          toggleTheme={toggleTheme}
        />
      </aside>
      <div className="pane">
        <main id="main" className="page" ref={main} tabIndex={-1}>
          {children}
        </main>
      </div>
    </div>
  );
}

/** One view: its title, the account status and its primary action, then its content. */
export function Page({
  title,
  status,
  action,
  hidden,
  children,
}: {
  title: string;
  status?: ReactNode;
  action?: ReactNode;
  hidden?: boolean;
  children: ReactNode;
}) {
  return (
    <section className="view" hidden={hidden}>
      <header className="page-head">
        <h1>{title}</h1>
        {status}
        <span className="bar-gap" />
        {action}
      </header>
      {children}
    </section>
  );
}
