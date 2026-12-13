import { CardanoWallet, MeshProvider } from "@meshsdk/react";
import "@meshsdk/react/styles.css";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Activity } from "./Activity";
import { AttackCard } from "./AttackCard";
import { Bills } from "./Bills";
import { Page, VIEW_LABELS, type View } from "./Frame";
import type { Backend } from "./lib/backend";
import { Onboarding } from "./Onboarding";
import { FreezeButton, Overview } from "./Overview";
import { SessionProvider, useSession } from "./session";
import { Settings } from "./Settings";
import { Suppliers } from "./Suppliers";
import { SupplierTool, type KeyPair } from "./SupplierTool";
import type { Theme } from "./theme";

function AccountStatus() {
  const { state } = useSession();
  if (!state) return null;
  return (
    <span className={state.frozen ? "pill frozen" : "pill active"}>
      {state.frozen ? "Frozen" : "Active"}
    </span>
  );
}

interface ShellProps {
  view: View;
  hidden: boolean;
  theme: Theme;
  onOwned: (owned: boolean) => void;
  attackSlot: HTMLElement | null;
  onSelect: (view: View) => void;
}

function Shell({
  view,
  hidden,
  theme,
  onOwned,
  attackSlot,
  onSelect,
}: ShellProps) {
  const { backend, ref, notice, clearNotice } = useSession();
  const [barSlot, setBarSlot] = useState<HTMLElement | null>(null);
  const [key, setKey] = useState<{ pair?: KeyPair; saved: boolean }>({
    saved: true,
  });
  const owned = ref !== undefined;
  useEffect(() => {
    onOwned(owned);
  }, [owned, onOwned]);
  useEffect(() => {
    clearNotice();
  }, [view, clearNotice]);

  const keys = {
    pair: key.pair,
    saved: key.saved,
    set: (pair: KeyPair | undefined, saved: boolean) => {
      setKey({ ...(pair ? { pair } : {}), saved });
    },
  };
  const tool = <SupplierTool keys={keys} />;

  return (
    <>
      {attackSlot && backend.mode === "demo"
        ? createPortal(<AttackCard keys={keys} />, attackSlot)
        : null}
      <Page
        title={VIEW_LABELS[view]}
        hidden={hidden}
        status={<AccountStatus />}
        action={
          <>
            <span ref={setBarSlot} className="bar-slot" />
            {view === "overview" ? <FreezeButton /> : null}
            {backend.mode === "live" && !backend.readOnly ? (
              <CardanoWallet isDark={theme === "dark"} />
            ) : null}
          </>
        }
      >
        <div role="status" className="notice-slot">
          {notice && view !== "bills" ? (
            <p className={`notice ${notice.kind}`}>{notice.text}</p>
          ) : null}
        </div>
        {view === "overview" ? (
          owned ? (
            <Overview
              onViewAll={() => {
                onSelect("bills");
              }}
            />
          ) : (
            <Onboarding />
          )
        ) : null}
        {view === "suppliers" ? <Suppliers barSlot={barSlot} /> : null}
        {view === "bills" ? (
          owned ? (
            <Bills tool={backend.readOnly ? undefined : tool} />
          ) : (
            tool
          )
        ) : null}
        {view === "activity" ? <Activity /> : null}
        {view === "settings" ? <Settings /> : null}
      </Page>
    </>
  );
}

export function App({
  backend,
  attemptsUrl,
  ...shell
}: {
  backend: Backend;
  attemptsUrl?: string | undefined;
} & ShellProps) {
  return (
    <MeshProvider>
      <SessionProvider
        key={backend.readOnly ? "readonly" : backend.mode}
        backend={backend}
        attemptsUrl={attemptsUrl}
      >
        <Shell {...shell} />
      </SessionProvider>
    </MeshProvider>
  );
}
