import { defineConfig } from "vitest/config";
import baseConfig from "./vitest.config.js";

// Certification tier: tests that spawn the CLI or probe the host shell.
export default defineConfig({
  ...baseConfig,
  test: {
    ...(baseConfig.test ?? {}),
    include: [
      "test/cli.test.ts",
      "test/conformance.test.ts",
      "test/configuration.test.ts",
      "test/trial.test.ts",
    ],
  },
});
