import { canonicalHash } from "../util.js";
import type { CreatorState } from "../types.js";
import { authoringSessionGateway } from "./lifecycle.js";
import type {
  AuthoringLaneId,
  AuthoringLaneOutput,
  AuthoringPlan,
  AuthoringReadiness,
} from "./types.js";
import {
  packageOutputs,
  reviewAuthoringDraft,
  submitAuthoringDraft,
  type AuthoringDraft,
} from "./session-draft.js";

export interface AuthoringSessionProjection {
  readonly schemaRevision: 1;
  readonly generationId: string;
  readonly protocolHash: string;
  readonly authoringInputHash: string;
  readonly revision: number;
  readonly completedLanes: readonly AuthoringLaneId[];
  readonly nextLanes: readonly AuthoringLaneId[];
  readonly status: AuthoringReadiness["status"];
}
export interface AuthoringCommandTarget {
  readonly generationId: string;
  readonly lane: AuthoringLaneId;
  readonly inputHash: string;
  readonly combined: boolean;
}

export interface AuthoringOutputReceipt {
  readonly schemaRevision: 1;
  readonly generationId: string;
  readonly lane: AuthoringLaneId;
  readonly revision: number;
  readonly protocolHash: string;
  readonly authoringInputHash: string;
  readonly outputHash: string;
  readonly authoredMaterialHash: string;
}

export interface AuthoringReplayEntry {
  lane: AuthoringLaneId;
  output: AuthoringLaneOutput;
  revision: number;
  receipt: AuthoringOutputReceipt | null;
}

export interface PreparedAuthoringSession {
  generationId: string;
  state: CreatorState;
  plan: AuthoringPlan;
  readiness: AuthoringReadiness;
  projection: AuthoringSessionProjection;
}

function laneHash(
  session: PreparedAuthoringSession,
  lane: AuthoringLaneId,
): string {
  const { generationId, plan, readiness, projection } = session;
  const dependencies = plan.lanes.find(
    (definition) => definition.id === lane,
  )!.dependencies;
  return canonicalHash({
    packageId: generationId,
    authoringInputHash: projection.authoringInputHash,
    own: readiness.records[lane]?.authoredMaterialHash ?? null,
    ...(lane === "workflow-entry" &&
      plan.semanticDossier?.workingDossier?.content.contract && {
        nodeGuidance: laneHash(session, "skill-core"),
      }),
    dependencies: dependencies.map((id) => ({
      lane: id,
      hash: readiness.records[id]?.authoredMaterialHash ?? null,
    })),
  });
}

function target(
  session: PreparedAuthoringSession,
  lane: AuthoringLaneId,
  combined: boolean,
): AuthoringCommandTarget {
  const writer = laneHash(session, lane);
  return {
    lane,
    combined,
    generationId: session.generationId,
    inputHash: combined
      ? canonicalHash({ writer, review: laneHash(session, "skill-review") })
      : writer,
  };
}

async function project(
  state: CreatorState,
  generationId: string,
  plan: AuthoringPlan,
): Promise<PreparedAuthoringSession> {
  const readiness = await authoringSessionGateway().readiness(state);
  const current = state.authoring;
  if (
    !current ||
    current.protocolHash !== plan.protocolHash ||
    current.authoringPlanHash !== plan.authoringPlanHash
  )
    throw new Error("Authoring protocol or plan changed");
  const projection: AuthoringSessionProjection = {
    schemaRevision: 1,
    generationId,
    protocolHash: current.protocolHash,
    authoringInputHash: current.authoringInputHash,
    revision: current.revision,
    completedLanes: [...readiness.completedLanes],
    nextLanes: [...readiness.nextLanes],
    status: readiness.status,
  };
  return { state, generationId, plan, readiness, projection };
}

async function record(
  state: CreatorState,
  generationId: string,
  lane: AuthoringLaneId,
  output: AuthoringLaneOutput,
) {
  const revision = state.authoring!.revision;
  const record = await authoringSessionGateway().record({
    state,
    lane,
    record: { ...output, expectedRevision: revision },
    expectedRevision: revision,
    confirmed: true,
  });
  const receipt: AuthoringOutputReceipt = Object.freeze({
    schemaRevision: 1,
    generationId,
    lane,
    revision: record.revision!,
    protocolHash: record.protocolHash,
    authoringInputHash: record.authoringInputHash,
    outputHash: canonicalHash(output),
    authoredMaterialHash: record.authoredMaterialHash,
  });
  return { output, record, receipt };
}

async function prepare(
  state: CreatorState,
  generationId: string,
  plan: AuthoringPlan,
  history: readonly AuthoringReplayEntry[] = [],
) {
  for (const entry of history) {
    if (
      entry.revision !== state.authoring!.revision + 1 ||
      entry.output.lane !== entry.lane
    )
      throw new Error("Authoring replay revision or lane changed");
    if (
      entry.receipt &&
      (entry.receipt.generationId !== generationId ||
        entry.receipt.protocolHash !== plan.protocolHash ||
        entry.receipt.outputHash !== canonicalHash(entry.output))
    )
      throw new Error("Authoring output receipt mismatch");
    const { receipt } = await record(
      state,
      generationId,
      entry.lane,
      entry.output,
    );
    if (
      receipt.protocolHash !== plan.protocolHash ||
      (entry.receipt && canonicalHash(receipt) !== canonicalHash(entry.receipt))
    )
      throw new Error("Authoring output receipt mismatch");
  }
  return project(state, generationId, plan);
}

async function dispatch(
  session: PreparedAuthoringSession,
  lane: AuthoringLaneId,
  options: {
    repair?: boolean;
    finding?: boolean;
    expectedRevision?: number;
  } = {},
) {
  const { readiness, state, plan } = session;
  const mapped = !!plan.semanticDossier?.workingDossier?.content.contract;
  const prior = readiness.records[lane];
  const upstream = prior?.action?.target || prior?.action?.kind === "bug";
  if (
    options.expectedRevision !== undefined &&
    (!options.repair ||
      !prior ||
      prior.revision !== options.expectedRevision ||
      prior.status !== "DONE_WITH_CONCERNS" ||
      readiness.completedLanes.includes(lane) ||
      upstream)
  )
    throw new Error("The current lane report cannot be revised here");
  if (
    !options.repair &&
    ((mapped && lane === "skill-core") ||
      readiness.completedLanes.includes(lane))
  )
    return null;
  if (!options.finding && upstream) return null;
  const decision = await authoringSessionGateway().decide({
    state,
    operation: "dispatch",
    lane,
  });
  if (!decision.allowed) return null;
  const companion = mapped && lane === "workflow-entry";
  return {
    companion,
    target: (reviewBrief: boolean) =>
      target(session, lane, companion && !options.repair && reviewBrief),
  };
}

async function supersede(
  session: PreparedAuthoringSession,
  command: AuthoringCommandTarget,
) {
  if (command.generationId !== session.generationId) return true;
  if (session.projection.revision !== session.state.authoring?.revision)
    session = await project(session.state, session.generationId, session.plan);
  if (
    command.inputHash !==
    target(session, command.lane, command.combined).inputHash
  )
    return true;
  return !(
    await authoringSessionGateway().decide({
      state: session.state,
      operation: "dispatch",
      lane: command.lane,
    })
  ).allowed;
}

async function claim(
  session: PreparedAuthoringSession,
  command: AuthoringCommandTarget,
) {
  if (await supersede(session, command))
    throw new Error("Superseded Authoring claim");
  return Object.freeze({
    ...command,
    protocolHash: session.projection.protocolHash,
  });
}

async function accept(
  session: PreparedAuthoringSession,
  command: AuthoringCommandTarget,
  approval:
    | { kind: "human"; confirmed: boolean; output: AuthoringLaneOutput }
    | {
        kind: "mapped";
        draft: AuthoringDraft;
        manualQuestions: readonly { jobId: string; question: string }[];
        jobId: string;
      },
) {
  await claim(session, command);
  if (approval.kind === "human" && approval.confirmed !== true)
    throw new Error("Confirm this Authoring output");
  if (approval.kind === "mapped") {
    if (!session.plan.semanticDossier?.workingDossier?.content.contract)
      throw new Error("A mapped draft requires a frozen map");
    const review = reviewAuthoringDraft(
      { jobId: approval.jobId, mapped: true, packageReview: command.combined },
      approval.draft,
      approval.manualQuestions,
    );
    if (review.blockers.length || review.reviewNeeded)
      throw new Error("Unresolved mapped review");
  }
  const outputs =
    approval.kind === "human"
      ? [approval.output]
      : packageOutputs(approval.draft);
  if (outputs[0]?.lane !== command.lane)
    throw new Error("Authoring lane changed");
  const entries = [];
  for (const output of outputs)
    entries.push(
      await record(
        session.state,
        session.generationId,
        output.lane as AuthoringLaneId,
        output,
      ),
    );
  return entries;
}

async function assemble(
  session: PreparedAuthoringSession,
  confirmed: boolean,
  blockers: readonly string[] = [],
) {
  if (blockers.length)
    throw new Error("Resolve outstanding findings before assembly");
  return authoringSessionGateway().assemble(session.state, confirmed);
}

import { instrument } from "../telemetry.js";
export const authoringSession = Object.freeze({
  prepare: instrument("authoring", "prepare", prepare),
  dispatch: instrument("authoring", "dispatch", dispatch),
  claim: instrument("authoring", "claim", claim),
  submit: instrument("authoring", "submit", submitAuthoringDraft),
  review: instrument("authoring", "review", reviewAuthoringDraft),
  accept: instrument("authoring", "accept", accept),
  supersede: instrument("authoring", "supersede", supersede),
  assemble: instrument("authoring", "assemble", assemble),
  assemblyPreview: (session: PreparedAuthoringSession) =>
    authoringSessionGateway().decide({
      state: session.state,
      operation: "assemble",
    }),
});
export type AuthoringSession = typeof authoringSession;
