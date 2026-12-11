import { MeshProvider } from "@meshsdk/react";
import "@meshsdk/react/styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createFakeBackend } from "./lib/fake";
import "./styles.css";

const keys = {
  blockfrost: import.meta.env.VITE_BLOCKFROST_KEY,
  demeter: import.meta.env.VITE_DEMETER_API_KEY,
};
const backend =
  keys.blockfrost?.trim() || keys.demeter?.trim()
    ? (await import("./lib/live")).createLiveBackend(keys)
    : createFakeBackend();

const root = document.getElementById("root");
if (!root) throw new Error("index.html has no #root");
createRoot(root).render(
  <StrictMode>
    <MeshProvider>
      <App backend={backend} attemptsUrl={import.meta.env.VITE_ATTEMPTS_URL} />
    </MeshProvider>
  </StrictMode>,
);
