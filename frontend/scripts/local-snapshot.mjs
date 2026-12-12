// Reads the preprod account for the local dashboard's read-only view, unless a key is set,
// since the dashboard then reads the chain itself. A failed read never stops the run.
// Usage, from the frontend folder: node scripts/local-snapshot.mjs [snapshot script]
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const KEYS = ["VITE_BLOCKFROST_KEY", "VITE_DEMETER_API_KEY"];
const files = [".env", ".env.local"].map((f) =>
  existsSync(f) ? readFileSync(f, "utf-8") : "",
);
const keyed = KEYS.some(
  (k) =>
    (process.env[k] ?? "").trim() !== "" ||
    files.some((text) => new RegExp(`^${k}=[ \\t]*[^\\s#]`, "m").test(text)),
);

// An earlier run's snapshot must never ship as the current state when this read fails.
rmSync(
  fileURLToPath(new URL("../public/live-snapshot.json", import.meta.url)),
  {
    force: true,
  },
);

if (!keyed) {
  const script =
    process.argv[2] ?? fileURLToPath(new URL("snapshot.mjs", import.meta.url));
  const run = spawnSync(process.execPath, [script], {
    stdio: ["ignore", "inherit", "ignore"],
    timeout: 120_000,
  });
  if (run.status !== 0)
    console.log(
      "Could not read the preprod account (offline or Koios down), so the dashboard runs in demo mode.",
    );
}
