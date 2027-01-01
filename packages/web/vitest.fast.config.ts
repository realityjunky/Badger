import { defineConfig } from "vitest/config";
import baseConfig from "./vitest.config.js";

// Fast tier: all dashboard unit tests. The browser journeys in e2e/ are the
// web certification tier and run through Playwright (npm run test:e2e).
export default defineConfig({
  ...baseConfig,
  test: {
    ...(baseConfig.test ?? {}),
    include: [
      "test/activity.test.ts",
      "test/admin.test.ts",
      "test/approvals.test.ts",
      "test/contracts.test.ts",
      "test/dossier-diagram-layout.test.ts",
      "test/evaluations.test.ts",
      "test/host-setup.test.ts",
      "test/i18n.test.ts",
      "test/inbox.test.ts",
      "test/notifications.test.ts",
      "test/portal-language.test.ts",
      "test/preferences.test.ts",
      "test/provenance.test.ts",
      "test/routes.test.ts",
      "test/runtime-contract.test.ts",
      "test/saver.test.ts",
      "test/scope.test.ts",
      "test/skills.test.ts",
      "test/tokens.test.ts",
      "test/trial-runs.test.ts",
      "test/workflow-team.test.ts",
      "test/workflow-version.test.ts",
    ],
  },
});
