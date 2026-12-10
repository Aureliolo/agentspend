import { MeshProvider } from "@meshsdk/react";
import "@meshsdk/react/styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createFakeBackend } from "./lib/fake";
import "./styles.css";

const key = import.meta.env.VITE_BLOCKFROST_KEY;
const backend = key
  ? (await import("./lib/live")).createLiveBackend(key)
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
