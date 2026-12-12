import { CardanoWallet } from "@meshsdk/react";
import { useState } from "react";
import { Activity } from "./Activity";
import { Guide } from "./Guide";
import type { Backend } from "./lib/backend";
import { utcTime } from "./lib/snapshot";
import { Onboarding } from "./Onboarding";
import { Overview } from "./Overview";
import { Payments } from "./Payments";
import { SessionProvider, useSession } from "./session";
import { Suppliers } from "./Suppliers";
import { SupplierTool, type KeyPair, type Scenario } from "./SupplierTool";
import { Brand, ThemeButton, useTheme } from "./theme";

const VIEWS = [
  ["overview", "Account"],
  ["suppliers", "Suppliers"],
  ["payments", "Payments"],
  ["activity", "Agent activity"],
  ["invoice", "Supplier tool"],
] as const;
type View = (typeof VIEWS)[number][0];

interface Switch {
  onViewLive?: (() => void) | undefined;
  onViewDemo?: (() => void) | undefined;
  onStory?: (() => void) | undefined;
}

function Shell({ onViewLive, onViewDemo, onStory }: Switch) {
  const { backend, ref, notice, clearNotice } = useSession();
  const [view, setView] = useState<View>("overview");
  const [theme, toggleTheme] = useTheme();
  const [key, setKey] = useState<{ pair?: KeyPair; saved: boolean }>({
    saved: true,
  });
  const [autorun, setAutorun] = useState<Scenario>();
  const go = (next: View, run?: Scenario) => {
    clearNotice();
    setAutorun(run);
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
        <Brand>
          {backend.mode === "demo" ? (
            <span className="pill demo">Demo mode</span>
          ) : (
            <span className="pill">
              {backend.readOnly ? "Preprod, read-only" : "Preprod"}
            </span>
          )}
        </Brand>
        <div className="top-actions">
          {onStory ? (
            <button type="button" className="btn quiet" onClick={onStory}>
              Watch the story
            </button>
          ) : null}
          <ThemeButton theme={theme} toggle={toggleTheme} />
          {backend.mode === "live" && !backend.readOnly ? (
            <CardanoWallet isDark={theme === "dark"} />
          ) : null}
        </div>
      </header>
      {backend.mode === "demo" ? (
        <p role="note" className="demo-banner">
          Demo: the blockchain is simulated in your browser, so no account,
          payment or receipt exists on any chain.{" "}
          {onViewLive ? (
            <button type="button" className="link" onClick={onViewLive}>
              View the real preprod account (read-only snapshot)
            </button>
          ) : null}
        </p>
      ) : null}
      {backend.readOnly ? (
        <p role="note" className="demo-banner">
          Snapshot of the real preprod account, read at{" "}
          <strong>
            {backend.readAt ? utcTime(backend.readAt) : "an earlier time"}
          </strong>{" "}
          when this site was built. Nothing can be signed or submitted here.{" "}
          {onViewDemo ? (
            <button type="button" className="link block" onClick={onViewDemo}>
              Back to the demo
            </button>
          ) : null}
        </p>
      ) : null}
      <nav className="tabs" aria-label="Sections">
        {VIEWS.filter(
          ([id]) =>
            (owned || !ownerViews.includes(id)) &&
            !(backend.readOnly && id === "invoice"),
        ).map(([id, label]) => (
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
        ))}
      </nav>
      <main id="main">
        <div role="status" className="notice-slot">
          {notice && shown !== "invoice" ? (
            <p className={`notice ${notice.kind}`}>{notice.text}</p>
          ) : null}
        </div>
        {shown === "overview" ? (
          owned ? (
            <Overview
              guide={backend.mode === "demo" ? <Guide go={go} /> : undefined}
            />
          ) : (
            <Onboarding />
          )
        ) : null}
        {shown === "suppliers" ? <Suppliers /> : null}
        {shown === "payments" ? <Payments /> : null}
        {shown === "activity" ? <Activity /> : null}
        {shown === "invoice" ? (
          <SupplierTool
            autorun={autorun}
            onAutorun={() => {
              setAutorun(undefined);
            }}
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
  onViewLive,
  onViewDemo,
  onStory,
}: {
  backend: Backend;
  attemptsUrl?: string | undefined;
} & Switch) {
  return (
    <SessionProvider
      key={backend.readOnly ? "readonly" : backend.mode}
      backend={backend}
      attemptsUrl={attemptsUrl}
    >
      <Shell
        onViewLive={onViewLive}
        onViewDemo={onViewDemo}
        onStory={onStory}
      />
    </SessionProvider>
  );
}
