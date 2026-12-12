import { lazy, Suspense, useEffect, useState } from "react";
import { TryIt } from "./TryIt";
import type { Backend } from "./lib/backend";
import {
  createSnapshotBackend,
  fetchSnapshot,
  type Snapshot,
} from "./lib/snapshot";

// The dashboard and the chain code behind it load after the first screen is up.
const loadApp = () => import("./App");
const App = lazy(() => loadApp().then((m) => ({ default: m.App })));

// Once the first screen has painted, the browser fetches the dashboard while the visitor reads.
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
  const [intro, setIntro] = useState(!keyed);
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
  useEffect(prefetchWhenIdle, []);
  useEffect(() => {
    // Keys take priority, so the snapshot view is offered only from the demo.
    if (!keyed) void fetchSnapshot(snapshotUrl).then(setSnapshot);
  }, [keyed, snapshotUrl]);
  if (intro) {
    return (
      <TryIt
        play={async () => {
          const [{ playStory }, b] = await Promise.all([
            import("./lib/story"),
            load(),
          ]);
          return playStory(b);
        }}
        onOpenDashboard={() => {
          setIntro(false);
        }}
        onViewLive={
          snapshot
            ? () => {
                setOther(createSnapshotBackend(snapshot));
                setIntro(false);
              }
            : undefined
        }
      />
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
        onViewLive={
          snapshot
            ? () => {
                setOther(createSnapshotBackend(snapshot));
              }
            : undefined
        }
        onStory={
          keyed
            ? undefined
            : () => {
                setOther(undefined);
                setIntro(true);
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
