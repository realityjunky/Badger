import { defineConfig } from "vitest/config";
import baseConfig from "./vitest.config.js";

// Certification tier: the web browser journeys are Playwright specs in e2e/,
// run by `npm run test:e2e` and the web-e2e CI job. No Vitest file is in the
// web certification tier, so this config matches nothing and succeeds.
export default defineConfig({
  ...baseConfig,
  test: {
    ...(baseConfig.test ?? {}),
    include: [],
    passWithNoTests: true,
  },
});
