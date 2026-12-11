import { MeshProvider } from "@meshsdk/react";
import "@meshsdk/react/styles.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import type { Backend } from "./lib/backend";
import { createFakeBackend } from "./lib/fake";
import {
  createSnapshotBackend,
  fetchSnapshot,
  type Snapshot,
} from "./lib/snapshot";
import "./styles.css";

const keys = {
  blockfrost: import.meta.env.VITE_BLOCKFROST_KEY,
  demeter: import.meta.env.VITE_DEMETER_API_KEY,
};
const keyed = [keys.blockfrost, keys.demeter].some((k) => k?.trim());
const first: Backend = keyed
  ? (await import("./lib/live")).createLiveBackend(keys)
  : createFakeBackend();

function Root() {
  const [backend, setBackend] = useState(first);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  useEffect(() => {
    // Keys take priority, so the snapshot view is offered only from the demo.
    if (!keyed)
      void fetchSnapshot(`${import.meta.env.BASE_URL}live-snapshot.json`).then(
        setSnapshot,
      );
  }, []);
  return (
    <App
      backend={backend}
      attemptsUrl={import.meta.env.VITE_ATTEMPTS_URL}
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

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");
createRoot(root).render(
  <StrictMode>
    <MeshProvider>
      <Root />
    </MeshProvider>
  </StrictMode>,
);
