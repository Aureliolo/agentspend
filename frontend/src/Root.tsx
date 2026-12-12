import { lazy, Suspense, useEffect, useState } from "react";
import type { IntroView } from "./App";
import { Frame, Page, VIEW_LABELS, type View } from "./Frame";
import { TryIt } from "./TryIt";
import { useTheme } from "./theme";
import { ValidatorCheck } from "./ValidatorCheck";
import type { Backend } from "./lib/backend";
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
function prefetchWhenIdle(): () => void {
  const fetchApp = () => {
    loadApp().catch(() => undefined);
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

export function Root({
  load,
  keyed,
  snapshotUrl,
  attemptsUrl,
}: {
  /** Makes the backend the first screen and the dashboard start from. Called once per page. */
  load: () => Promise<Backend>;
  keyed: boolean;
  snapshotUrl: string;
  attemptsUrl?: string | undefined;
}) {
  const [first, setFirst] = useState<Backend>();
  const [other, setOther] = useState<Backend>();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  // Keys put the dashboard first, so only the demo opens on the story.
  const [intro, setIntro] = useState<IntroView | undefined>(
    keyed ? undefined : "demo",
  );
  const [start, setStart] = useState<View>("overview");
  const [theme, toggleTheme] = useTheme();
  const backend = other ?? first;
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
  useEffect(() => {
    if (intro && first && storyLoaded && !busy) return prefetchWhenIdle();
    return undefined;
  }, [intro, first, storyLoaded, busy]);
  useEffect(() => {
    // Keys take priority, so the snapshot view is offered only from the demo.
    if (!keyed) void fetchSnapshot(snapshotUrl).then(setSnapshot);
  }, [keyed, snapshotUrl]);
  if (intro) {
    return (
      <Frame
        view={intro}
        views={Object.keys(VIEW_LABELS) as View[]}
        onSelect={(next) => {
          if (next === "demo" || next === "validators") setIntro(next);
          else {
            setStart(next);
            setIntro(undefined);
          }
        }}
        mode={{ kind: "demo" }}
        theme={theme}
        toggleTheme={toggleTheme}
        onSwitch={
          snapshot
            ? () => {
                setOther(createSnapshotBackend(snapshot));
                setStart("overview");
                setIntro(undefined);
              }
            : undefined
        }
      >
        <Page title={VIEW_LABELS[intro]}>
          <div className="view" hidden={intro !== "demo"}>
            <TryIt
              play={async () => {
                const [{ playStory }, b] = await Promise.all([
                  import("./lib/story"),
                  load(),
                ]);
                return playStory(b);
              }}
              onBusy={setBusy}
            />
          </div>
          <div className="view" hidden={intro !== "validators"}>
            <ValidatorCheck />
          </div>
        </Page>
      </Frame>
    );
  }
  if (!backend)
    return (
      <p role="status" className="loading">
        Loading the dashboard…
      </p>
    );
  return (
    <Suspense
      fallback={
        <p role="status" className="loading">
          Loading the dashboard…
        </p>
      }
    >
      <App
        backend={backend}
        attemptsUrl={attemptsUrl}
        initial={start}
        onViewLive={
          snapshot
            ? () => {
                setOther(createSnapshotBackend(snapshot));
              }
            : undefined
        }
        onIntro={
          keyed
            ? undefined
            : (next) => {
                setOther(undefined);
                setIntro(next);
              }
        }
        onViewDemo={
          backend.readOnly
            ? () => {
                setOther(undefined);
              }
            : undefined
        }
      />
    </Suspense>
  );
}
