import { lazy, Suspense, useEffect, useState } from "react";
import {
  ACCOUNT_VIEWS,
  Frame,
  OWNER_VIEWS,
  Page,
  TRY_VIEWS,
  VIEW_LABELS,
  type Mode,
  type View,
} from "./Frame";
import { TryIt } from "./TryIt";
import { useTheme } from "./theme";
import type { Backend } from "./lib/backend";
import type { BillTab } from "./lib/feed";
import {
  createSnapshotBackend,
  fetchSnapshot,
  type Snapshot,
} from "./lib/snapshot";

// The dashboard and the chain code behind it load after the first screen is up.
const loadApp = () => import("./App");
const App = lazy(() => loadApp().then((m) => ({ default: m.App })));

// The dashboard is fetched only when the browser is idle, after what Play needs has loaded,
// so it does not compete with the story chunk. A Play pressed while the download is already
// running can still meet the App chunk's evaluation during the story.
function prefetchWhenIdle(done: () => void): () => void {
  const fetchApp = () => {
    loadApp().then(done, () => undefined);
  };
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(fetchApp, { timeout: 2_000 });
    return () => {
      cancelIdleCallback(id);
    };
  }
  const id = setTimeout(fetchApp, 200);
  return () => {
    clearTimeout(id);
  };
}

const modeOf = (backend: Backend | undefined): Mode =>
  !backend || backend.mode === "demo"
    ? { kind: "demo" }
    : backend.readOnly
      ? { kind: "snapshot", readAt: backend.readAt }
      : { kind: "live" };

const loading = (
  <p role="status" className="loading">
    Loading the dashboard…
  </p>
);

/** Every view lives under one sidebar that is never rebuilt, so a move between views loses nothing. */
export function Root({
  load,
  keyed,
  snapshotUrl,
  attemptsUrl,
  initial,
}: {
  /** Makes the backend the first screen and the dashboard start from. Called once per page. */
  load: () => Promise<Backend>;
  keyed: boolean;
  snapshotUrl: string;
  attemptsUrl?: string | undefined;
  /** The old Agent activity page is gone, and its entry opens the refused bills. */
  initial?: View | "activity";
}) {
  const [first, setFirst] = useState<Backend>();
  const [other, setOther] = useState<Backend>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  // Keys put the dashboard first, so only the demo opens on the story.
  const [view, setView] = useState<View>(
    initial === "activity"
      ? "bills"
      : (initial ?? (keyed ? "overview" : "demo")),
  );
  const [billsTab, setBillsTab] = useState<BillTab>(
    initial === "activity" ? "refused" : "all",
  );
  const [frozen, setFrozen] = useState<boolean>();
  const [owned, setOwned] = useState(true);
  const [account, setAccount] = useState<View>("overview");
  const [mounted, setMounted] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [theme, toggleTheme] = useTheme();
  const backend = other ?? first;
  const demo = !keyed && backend?.readOnly !== true;
  const intro = TRY_VIEWS.includes(view);
  useEffect(() => {
    let live = true;
    void load().then((b) => {
      if (live) setFirst(b);
    });
    return () => {
      live = false;
    };
  }, [load]);
  const [storyLoaded, setStoryLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (first)
      void import("./lib/story").then(() => {
        setStoryLoaded(true);
      });
  }, [first]);
  if (!intro && !mounted) setMounted(true);
  useEffect(() => {
    if (intro && first && storyLoaded && !busy)
      return prefetchWhenIdle(() => {
        setMounted(true);
      });
    return undefined;
  }, [intro, first, storyLoaded, busy]);
  useEffect(() => {
    // Keys take priority, so the snapshot view is offered only from the demo.
    if (!keyed) void fetchSnapshot(snapshotUrl).then(setSnapshot);
  }, [keyed, snapshotUrl]);

  const views = ACCOUNT_VIEWS.filter((v) => owned || !OWNER_VIEWS.includes(v));
  const tryViews = demo ? TRY_VIEWS : [];
  const shown =
    views.includes(view) || (demo && intro) ? view : (views[0] ?? "overview");
  // The account's page stays put, hidden, while the demo's own pages show.
  if (!intro && account !== shown) setAccount(shown);
  const toSnapshot = snapshot
    ? () => {
        setOther(createSnapshotBackend(snapshot));
        if (intro) setView("overview");
      }
    : undefined;

  return (
    <Frame
      view={shown}
      views={views}
      tryViews={tryViews}
      onSelect={setView}
      mode={modeOf(backend)}
      theme={theme}
      toggleTheme={toggleTheme}
      frozen={frozen}
      onSwitch={
        backend?.readOnly
          ? () => {
              setOther(undefined);
            }
          : toSnapshot
      }
    >
      {keyed ? null : (
        <>
          <Page title={VIEW_LABELS.demo} hidden={shown !== "demo"}>
            <TryIt
              play={async () => {
                const [{ playStory }, b] = await Promise.all([
                  import("./lib/story"),
                  load(),
                ]);
                return playStory(b);
              }}
              onBusy={setBusy}
              slotRef={setSlot}
            />
          </Page>
        </>
      )}
      {mounted && backend ? (
        <Suspense fallback={intro ? null : loading}>
          <App
            backend={backend}
            attemptsUrl={attemptsUrl}
            view={account}
            hidden={intro}
            onSelect={setView}
            theme={theme}
            onOwned={setOwned}
            onStatus={setFrozen}
            billsTab={billsTab}
            onBillsTab={setBillsTab}
            attackSlot={slot}
          />
        </Suspense>
      ) : intro ? null : (
        loading
      )}
    </Frame>
  );
}
