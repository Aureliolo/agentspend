import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import { defineConfig } from "vitest/config";

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    // Mesh and the off-chain library use Node globals (Buffer, process, stream) that a browser lacks.
    // Vitest runs in Node, whose own Buffer the polyfill would replace and break.
    ...(mode === "test"
      ? []
      : [
          nodePolyfills({
            globals: { global: true, process: true, Buffer: true },
          }),
        ]),
  ],
  // The library is linked from its own folder, so share one copy of Mesh with the dashboard.
  // @contracts-library/meshjs imports the polyfill shims from a folder that has no copy of the plugin.
  resolve: {
    dedupe: ["@meshsdk/core"],
    alias: {
      "vite-plugin-node-polyfills/shims": fileURLToPath(
        new URL(
          "./node_modules/vite-plugin-node-polyfills/shims",
          import.meta.url,
        ),
      ),
    },
  },
  build: { target: "es2022" },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test-setup.ts"],
    exclude: ["smoke/**", "node_modules/**", "dist/**"],
  },
}));
