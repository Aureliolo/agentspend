import { useEffect, useState } from "react";
import { App } from "./App";
import type { Backend } from "./lib/backend";
import {
  createSnapshotBackend,
  fetchSnapshot,
  type Snapshot,
} from "./lib/snapshot";

export function Root({
  first,
  keyed,
  snapshotUrl,
  attemptsUrl,
}: {
  first: Backend;
  keyed: boolean;
  snapshotUrl: string;
  attemptsUrl?: string | undefined;
}) {
  const [backend, setBackend] = useState(first);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  useEffect(() => {
    // Keys take priority, so the snapshot view is offered only from the demo.
    if (!keyed) void fetchSnapshot(snapshotUrl).then(setSnapshot);
  }, [keyed, snapshotUrl]);
  return (
    <App
      backend={backend}
      attemptsUrl={attemptsUrl}
      onViewLive={
        snapshot
          ? () => {
              setBackend(createSnapshotBackend(snapshot));
            }
          : undefined
      }
      onViewDemo={
        backend.readOnly
          ? () => {
              setBackend(first);
            }
          : undefined
      }
    />
  );
}
