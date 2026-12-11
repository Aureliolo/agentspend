import { CardanoWallet } from "@meshsdk/react";
import { useEffect, useState } from "react";
import { Activity } from "./Activity";
import { Guide } from "./Guide";
import type { Backend } from "./lib/backend";
import { Onboarding } from "./Onboarding";
import { Overview } from "./Overview";
import { Payments } from "./Payments";
import { SessionProvider, useSession } from "./session";
import { Suppliers } from "./Suppliers";
import { SupplierTool, type KeyPair } from "./SupplierTool";

type Theme = "light" | "dark";
const VIEWS = [
  ["overview", "Account"],
  ["suppliers", "Suppliers"],
  ["payments", "Payments"],
  ["activity", "Agent activity"],
  ["invoice", "Supplier tool"],
] as const;
type View = (typeof VIEWS)[number][0];

function systemTheme(): Theme {
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function Shell() {
  const { backend, ref, notice, clearNotice } = useSession();
  const [view, setView] = useState<View>("overview");
  const [theme, setTheme] = useState<Theme>(systemTheme);
  const [key, setKey] = useState<{ pair?: KeyPair; saved: boolean }>({
    saved: true,
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const go = (next: View) => {
    clearNotice();
    setView(next);
  };

  const owned = ref !== undefined;
  const ownerViews: View[] = ["suppliers", "payments", "activity"];
  const shown = !owned && ownerViews.includes(view) ? "overview" : view;

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="top">
        <div className="brand">
          <span className="logo" aria-hidden="true" />
          <span>AgentSpend</span>
          {backend.mode === "demo" ? (
            <span className="pill demo">Demo mode</span>
          ) : (
            <span className="pill">Preprod</span>
          )}
        </div>
        <div className="top-actions">
          <button
            type="button"
            className="btn quiet"
            onClick={() => {
              setTheme(theme === "dark" ? "light" : "dark");
            }}
          >
            {theme === "dark" ? "Light theme" : "Dark theme"}
          </button>
          {backend.mode === "live" ? (
            <CardanoWallet isDark={theme === "dark"} />
          ) : null}
        </div>
      </header>
      {backend.mode === "demo" ? (
        <p role="note" className="demo-banner">
          Demo mode. Only the blockchain is simulated, in your browser. Invoices
          are signed and checked with the real library, but no account, payment
          or receipt exists on any chain.
        </p>
      ) : null}
      <nav className="tabs" aria-label="Sections">
        {VIEWS.filter(([id]) => owned || !ownerViews.includes(id)).map(
          ([id, label]) => (
            <button
              key={id}
              type="button"
              aria-current={shown === id ? "page" : undefined}
              onClick={() => {
                go(id);
              }}
            >
              {label}
            </button>
          ),
        )}
      </nav>
      <main id="main">
        <div role="status" className="notice-slot">
          {notice && shown !== "invoice" ? (
            <p className={`notice ${notice.kind}`}>{notice.text}</p>
          ) : null}
        </div>
        {shown === "overview" && owned && backend.mode === "demo" ? (
          <Guide go={go} />
        ) : null}
        {shown === "overview" ? owned ? <Overview /> : <Onboarding /> : null}
        {shown === "suppliers" ? <Suppliers /> : null}
        {shown === "payments" ? <Payments /> : null}
        {shown === "activity" ? <Activity /> : null}
        {shown === "invoice" ? (
          <SupplierTool
            keys={{
              pair: key.pair,
              saved: key.saved,
              set: (pair, saved) => {
                setKey({ ...(pair ? { pair } : {}), saved });
              },
            }}
          />
        ) : null}
      </main>
    </>
  );
}

export function App({
  backend,
  attemptsUrl,
}: {
  backend: Backend;
  attemptsUrl?: string | undefined;
}) {
  return (
    <SessionProvider backend={backend} attemptsUrl={attemptsUrl}>
      <Shell />
    </SessionProvider>
  );
}
