import { defineConfig } from "vitest/config";
import baseConfig from "./vitest.config.js";

// Fast tier: in-process tests that do not spawn the MCP stdio entry point or
// exceed 20 seconds on the self-hosted Linux runner.
export default defineConfig({
  ...baseConfig,
  test: {
    ...(baseConfig.test ?? {}),
    include: [
      "test/http-operations.test.ts",
      "test/machine-verification.test.ts",
      "test/operations.test.ts",
      "test/response-contract.test.ts",
    ],
  },
});
