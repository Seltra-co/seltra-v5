import { defineConfig } from "vitest/config";

// The Seltra web gateway's own unit tests (publish, durability, sandbox execution). The desktop app's vitest config
// only includes src/**, so these run with: npx vitest run --config server/vitest.config.ts (from seltra-web/core).
export default defineConfig({
  test: {
    root: __dirname,
    include: ["src/**/*.test.ts"],
    // Remote tests touch real infrastructure; they only run when RUN_REMOTE=1 is set.
    exclude: ["**/node_modules/**", ...(process.env.RUN_REMOTE === "1" ? [] : ["**/*.remote.test.ts"])],
    environment: "node",
  },
});
