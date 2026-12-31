import { defineConfig } from "vitest/config";
import baseConfig from "./vitest.config.js";

// Fast tier: in-process tests that do not spawn child processes, build or
// bundle packages, run the HTTP service end to end, or exceed 20 seconds.
// Every test file belongs to exactly one tier; scripts/check-test-tiers.mjs
// proves the fast and certification lists cover the full suite.
export default defineConfig({
  ...baseConfig,
  test: {
    ...(baseConfig.test ?? {}),
    include: [
      "test/authoring-cross-validation.test.ts",
      "test/authoring-lifecycle-surface.test.ts",
      "test/authoring-migration.test.ts",
      "test/authoring-protocol.test.ts",
      "test/authoring-review.test.ts",
      "test/creator-proposal-binding.test.ts",
      "test/engine-evals.test.ts",
      "test/engine-foundation.integration.test.ts",
      "test/engine-guardrails.test.ts",
      "test/engine-loop.test.ts",
      "test/engine-public-api.test.ts",
      "test/engine-resolver.test.ts",
      "test/engine-state.test.ts",
      "test/factory-guide.test.ts",
      "test/human-decision.test.ts",
      "test/operations.test.ts",
      "test/package-paths.test.ts",
      "test/package-snapshot.test.ts",
      "test/plan-composition.test.ts",
      "test/plan-reconciliation.test.ts",
      "test/prefix-reuse.test.ts",
      "test/provenance.test.ts",
      "test/public-entry-surface.test.ts",
      "test/questionnaire-record-validation.test.ts",
      "test/questionnaire.test.ts",
      "test/script-effects.test.ts",
      "test/service-responses.test.ts",
      "test/skill-find.test.ts",
      "test/skill-load.test.ts",
      "test/skill-snapshot.test.ts",
      "test/skill-validate.test.ts",
      "test/source-scope.test.ts",
      "test/telemetry.test.ts",
      "test/trial-run.test.ts",
      "test/workflow-contract.test.ts",
      "test/workflow-findings.test.ts",
      "test/workflow-kernel-foundation.test.ts",
      "test/workflow-runtime-checkpoints-surface.test.ts",
      "test/workflow-runtime-facade.test.ts",
      "test/workflow-runtime-finalization-surface.test.ts",
      "test/workflow-runtime-snapshots-surface.test.ts",
      "test/workflow-upstream-return.test.ts",
      "test/working-dossier.test.ts",
      "test/workspace-layout.test.ts",
    ],
  },
});
