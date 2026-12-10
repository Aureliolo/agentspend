import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  // The library is linked from its own folder, so share one copy of Mesh with the dashboard.
  resolve: { dedupe: ["@meshsdk/core"] },
  build: { target: "es2022" },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test-setup.ts"],
  },
});
