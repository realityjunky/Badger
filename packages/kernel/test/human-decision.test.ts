import { expect, it } from "vitest";
import { canonicalHash } from "../src/util.js";
import {
  previewRunDecision,
  validateHumanDecision,
} from "../src/workflow-runtime/public.js";
import { frozenReport } from "./fixtures/runtime-contract.js";

it("binds each live Run gate, evidence and reviewer policy before delivery", async () => {
  const { continuation } = await frozenReport("awaiting-decision");
  const reviewer = { subject: "person", authorities: ["operator", "engineer"] };
  const answer = { choiceId: "yes", rationale: "Verified." };
  const expiresAt = "2026-12-21T12:00:00Z";
  const expected = (current = continuation, gate = "gate") =>
    previewRunDecision(current, gate, answer, reviewer, expiresAt).decision;
  const preview = expected();
  const identity = {
    actorId: reviewer.subject,
    requestId: "retry",
    auditRequestId: "audit",
    targetId: "gate",
    acceptedAt: "2026-12-21T11:45:00Z",
  };
  const decision = {
    ...preview,
    attestation: {
      ...identity,
      hash: canonicalHash({
        confirmationHash: preview.confirmationHash,
        ...identity,
      }),
    },
  };
  const now = new Date(identity.acceptedAt);
  validateHumanDecision(decision, preview, now);
  expect(() =>
    validateHumanDecision(decision, preview, new Date(expiresAt)),
  ).toThrow();
  const pending = continuation.pendingAction!;
  for (const stale of [
    expected(continuation, "replacement"),
    expected({
      ...continuation,
      pendingAction: { ...pending, id: "replacement" },
    }),
    expected({
      ...continuation,
      pendingAction: { ...pending, reviewer: { authorities: ["engineer"] } },
    }),
    expected({
      ...continuation,
      execution: { ...continuation.execution, packageHash: "b".repeat(64) },
    }),
    expected({
      ...continuation,
      currentArtifactVersions: {
        ...continuation.currentArtifactVersions,
        report: "changed",
      },
    }),
  ])
    expect(() => validateHumanDecision(decision, stale, now)).toThrow();
  expect(() =>
    previewRunDecision(
      continuation,
      "gate",
      { ...answer, rationale: "x".repeat(4097) },
      reviewer,
      expiresAt,
    ),
  ).toThrow();
});
