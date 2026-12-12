import { CardanoWallet, MeshProvider } from "@meshsdk/react";
import "@meshsdk/react/styles.css";
import { useState } from "react";
import { Activity } from "./Activity";
import { Bills } from "./Bills";
import { Frame, Page, VIEW_LABELS, type View } from "./Frame";
import type { Backend } from "./lib/backend";
import { Onboarding } from "./Onboarding";
import { FreezeButton, Overview } from "./Overview";
import { SessionProvider, useSession } from "./session";
import { Settings } from "./Settings";
import { Suppliers } from "./Suppliers";
import { SupplierTool, type KeyPair } from "./SupplierTool";
import { useTheme } from "./theme";

/** The views that run before any account is loaded. */
export type IntroView = Extract<View, "demo" | "validators">;

interface Switch {
  onViewLive?: (() => void) | undefined;
  onViewDemo?: (() => void) | undefined;
  onIntro?: ((view: IntroView) => void) | undefined;
}

function AccountStatus() {
  const { state } = useSession();
  if (!state) return null;
  return (
    <span className={state.frozen ? "pill frozen" : "pill active"}>
      {state.frozen ? "Frozen" : "Active"}
    </span>
  );
}

function Shell({
  initial,
  onViewLive,
  onViewDemo,
  onIntro,
}: Switch & { initial: View }) {
  const { backend, ref, notice, clearNotice } = useSession();
  const [view, setView] = useState<View>(initial);
  const [theme, toggleTheme] = useTheme();
  const [key, setKey] = useState<{ pair?: KeyPair; saved: boolean }>({
    saved: true,
  });

  const owned = ref !== undefined;
  const ownerViews: View[] = ["suppliers", "activity", "settings"];
  const views = (Object.keys(VIEW_LABELS) as View[]).filter(
    (id) =>
      (owned || !ownerViews.includes(id)) &&
      (onIntro !== undefined || (id !== "demo" && id !== "validators")),
  );
  const shown = views.includes(view) ? view : "overview";
  const go = (next: View) => {
    clearNotice();
    if (next === "demo" || next === "validators") onIntro?.(next);
    else setView(next);
  };

  const tool = (
    <SupplierTool
      keys={{
        pair: key.pair,
        saved: key.saved,
        set: (pair, saved) => {
          setKey({ ...(pair ? { pair } : {}), saved });
        },
      }}
    />
  );

  return (
    <Frame
      view={shown}
      views={views}
      onSelect={go}
      mode={
        backend.mode === "demo"
          ? { kind: "demo" }
          : backend.readOnly
            ? { kind: "snapshot", readAt: backend.readAt }
            : { kind: "live" }
      }
      onSwitch={backend.mode === "demo" ? onViewLive : onViewDemo}
      theme={theme}
      toggleTheme={toggleTheme}
    >
      <Page
        title={VIEW_LABELS[shown]}
        status={<AccountStatus />}
        action={
          <>
            {shown === "overview" ? <FreezeButton /> : null}
            {backend.mode === "live" && !backend.readOnly ? (
              <CardanoWallet isDark={theme === "dark"} />
            ) : null}
          </>
        }
      >
        <div role="status" className="notice-slot">
          {notice && shown !== "bills" ? (
            <p className={`notice ${notice.kind}`}>{notice.text}</p>
          ) : null}
        </div>
        {shown === "overview" ? (
          owned ? (
            <Overview
              onViewAll={() => {
                go("activity");
              }}
            />
          ) : (
            <Onboarding />
          )
        ) : null}
        {shown === "suppliers" ? <Suppliers /> : null}
        {shown === "bills" ? (
          owned ? (
            <Bills tool={backend.readOnly ? undefined : tool} />
          ) : (
            tool
          )
        ) : null}
        {shown === "activity" ? <Activity /> : null}
        {shown === "settings" ? <Settings /> : null}
      </Page>
    </Frame>
  );
}

export function App({
  backend,
  attemptsUrl,
  initial = "overview",
  onViewLive,
  onViewDemo,
  onIntro,
}: {
  backend: Backend;
  attemptsUrl?: string | undefined;
  initial?: View;
} & Switch) {
  return (
    <MeshProvider>
      <SessionProvider
        key={backend.readOnly ? "readonly" : backend.mode}
        backend={backend}
        attemptsUrl={attemptsUrl}
      >
        <Shell
          initial={initial}
          onViewLive={onViewLive}
          onViewDemo={onViewDemo}
          onIntro={onIntro}
        />
      </SessionProvider>
    </MeshProvider>
  );
}
