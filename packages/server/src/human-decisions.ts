import { canonicalHash } from "@realityjunky/badger";
import {
  validateHumanDecision,
  type HumanDecision,
  type HumanDecisionPreview,
} from "@realityjunky/badger/workflow-runtime";
import type { WriteContext } from "./audit.js";
import { RequestError } from "./http/errors.js";

export function decisionWindow(now: Date, previous = false) {
  const interval = 30 * 60 * 1000;
  return new Date(
    (Math.floor(now.getTime() / interval) + (previous ? 1 : 2)) * interval,
  ).toISOString();
}

export function attestDecision(
  preview: HumanDecisionPreview,
  context: WriteContext,
  targetId: string,
  requestId: string,
  now: Date,
): HumanDecision {
  if (
    context.channel !== "web" ||
    context.credential.kind === "token" ||
    preview.reviewer.subject !== context.personId
  )
    throw new RequestError(
      403,
      "Only a signed-in person may confirm a decision",
    );
  if (!(Date.parse(preview.expiresAt) > now.getTime()))
    throw new RequestError(409, "This decision expired. Review it again.");
  const identity = {
    actorId: context.personId,
    requestId,
    auditRequestId: context.requestId,
    targetId,
    acceptedAt: now.toISOString(),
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
  validateHumanDecision(decision, preview, now);
  return decision;
}
