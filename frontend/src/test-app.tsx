import { screen } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import { useCallback } from "react";
import { Root } from "./Root";
import type { View } from "./Frame";
import type { Backend } from "./lib/backend";

/** Goes to the attack tab of the Agent demo, where the supplier tool lives in demo mode. */
export async function openTool(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Agent demo" }));
  await user.click(screen.getByRole("tab", { name: "Try an attack" }));
}

/** The whole page around one backend, so a test drives the dashboard as a visitor does. */
export function App({
  backend,
  initial = "overview",
  keyed = true,
  snapshotUrl = "/none.json",
}: {
  backend: Backend;
  initial?: View | "activity";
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
