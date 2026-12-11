import { MeshProvider } from "@meshsdk/react";
import "@meshsdk/react/styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Root } from "./Root";
import type { Backend } from "./lib/backend";
import { createFakeBackend } from "./lib/fake";
import "./styles.css";

const keys = {
  blockfrost: import.meta.env.VITE_BLOCKFROST_KEY,
  demeter: import.meta.env.VITE_DEMETER_API_KEY,
};
const keyed = [keys.blockfrost, keys.demeter].some((k) => k?.trim());
const first: Backend = keyed
  ? (await import("./lib/live")).createLiveBackend(keys)
  : createFakeBackend();

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");
createRoot(root).render(
  <StrictMode>
    <MeshProvider>
      <Root
        first={first}
        keyed={keyed}
        snapshotUrl={`${import.meta.env.BASE_URL}live-snapshot.json`}
        attemptsUrl={import.meta.env.VITE_ATTEMPTS_URL}
      />
    </MeshProvider>
  </StrictMode>,
);
