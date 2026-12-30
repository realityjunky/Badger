import { defineConfig } from "vitest/config";
import baseConfig from "./vitest.config.js";

// Certification tier: tests that spawn the MCP stdio entry point or fresh
// Node processes, or exceed 20 seconds on the self-hosted Linux runner.
export default defineConfig({
  ...baseConfig,
  test: {
    ...(baseConfig.test ?? {}),
    include: [
      "test/certification.test.ts",
      "test/engineer.test.ts",
      "test/expert.test.ts",
      "test/host-check.test.ts",
      "test/hosts.test.ts",
      "test/laptop.test.ts",
      "test/operator.test.ts",
      "test/phase-connected.test.ts",
      "test/reporting.test.ts",
      "test/run-integrity.test.ts",
      "test/runtime-contract-conformance.test.ts",
    ],
  },
});
