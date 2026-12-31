import { defineConfig } from "vitest/config";
import baseConfig from "./vitest.config.js";

// Fast tier: in-process tests that do not spawn child processes or exceed
// 20 seconds on the self-hosted Linux runner.
export default defineConfig({
  ...baseConfig,
  test: {
    ...(baseConfig.test ?? {}),
    include: [
      "test/bundle.test.ts",
      "test/descriptors.test.ts",
      "test/install.test.ts",
    ],
  },
});
