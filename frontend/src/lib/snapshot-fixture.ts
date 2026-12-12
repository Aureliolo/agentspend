import { createFakeBackend } from "./fake";

/** A snapshot file's text, built from the demo account the way the build script writes a real one, scripts stripped. */
export async function snapshotFixture(): Promise<string> {
  const { seed, load } = createFakeBackend();
  if (!seed) throw new Error("the demo backend has no account");
  const account = load(seed);
  const state = await account.state();
  // The build script strips the scripts, so the fixture does too.
  const ref = Object.fromEntries(
    Object.entries(state.ref).filter(([key]) => key !== "scripts"),
  );
  return JSON.stringify(
    {
      readAt: "2026-12-11T18:05:00.000Z",
      state: { ...state, ref },
      payments: await account.history(),
      attempts: [
        {
          id: "ab".repeat(32),
          txHash: "ab".repeat(32),
          time: Date.parse("2026-12-11T22:30:45Z"),
          supplier: "cd".repeat(32),
          nonce: "4",
          amount: "5000000",
          unit: "",
          reasons: ["bad-signature"],
        },
      ],
    },
    (_key, v: unknown) =>
      typeof v === "bigint" ? { $bigint: v.toString() } : v,
  );
}
