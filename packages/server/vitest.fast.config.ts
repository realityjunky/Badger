import { defineConfig } from "vitest/config";
import baseConfig from "./vitest.config.js";

// Fast tier: default PGlite HTTP service tests without workers or
// Postgres-only paths that stay under 20 seconds on the self-hosted Linux
// runner. Every other test file is in the certification tier;
// scripts/check-test-tiers.mjs proves the lists cover the full suite.
export default defineConfig({
  ...baseConfig,
  test: {
    ...(baseConfig.test ?? {}),
    include: [
      "test/dashboard-navigation.test.ts",
      "test/demo.test.ts",
      "test/findings.test.ts",
      "test/invitation-delivery.test.ts",
      "test/local-mode.test.ts",
      "test/module-boundaries.test.ts",
      "test/preferences.test.ts",
      "test/proposal-kernel-change.test.ts",
      "test/skill-questionnaire.test.ts",
    ],
  },
});
