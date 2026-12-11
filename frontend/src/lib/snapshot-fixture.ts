import { createFakeBackend } from "./fake";

/** A snapshot file's text, built from the demo account the way the build script writes a real one. */
export async function snapshotFixture(): Promise<string> {
  const { seed, load } = createFakeBackend();
  if (!seed) throw new Error("the demo backend has no account");
  const account = load(seed);
  return JSON.stringify(
    {
      readAt: "2026-12-11T18:05:00.000Z",
      state: await account.state(),
      payments: await account.history(),
    },
    (_key, v: unknown) =>
      typeof v === "bigint" ? { $bigint: v.toString() } : v,
  );
}
