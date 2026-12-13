import { useCallback } from "react";
import { Root } from "./Root";
import type { View } from "./Frame";
import type { Backend } from "./lib/backend";

/** The whole page around one backend, so a test drives the dashboard as a visitor does. */
export function App({
  backend,
  initial = "overview",
  keyed = true,
  snapshotUrl = "/none.json",
}: {
  backend: Backend;
  initial?: View;
  keyed?: boolean;
  snapshotUrl?: string;
}) {
  const load = useCallback(() => Promise.resolve(backend), [backend]);
  return (
    <Root
      load={load}
      keyed={keyed}
      snapshotUrl={snapshotUrl}
      initial={initial}
    />
  );
}
