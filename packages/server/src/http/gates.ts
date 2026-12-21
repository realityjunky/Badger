import {
  gateCapability,
  workflowDecisionPreview,
  commitGate,
  readGateConfirmations,
} from "../gates.js";
import { workflowCapabilities } from "../workflow-access.js";
import { sourcesGateState } from "../workflow-gates.js";
import { sourceStudyGateState } from "../source-study-gates.js";
import { studyGateName } from "../source-study-invalidation.js";
import { listWorkflowVersions, readWorkflow } from "../workflows.js";
import type { AuthorizedRequest } from "./authorized-request.js";
import { readJsonBody } from "./body.js";
import { objectInput, RequestError } from "./errors.js";
import type { Queryable } from "../database/database.js";
import { dossierGateState, storeApprovedWorkingDossier } from "../dossier.js";
import type { DossierComposition } from "@realityjunky/badger";
import { planGateState } from "../plans.js";
import { generationGateState } from "../packages.js";
import { invalidateGate } from "../gates.js";
import { proposalGateState } from "../proposals.js";
import { readWorkingRevision } from "../working-dossier-store.js";
import { supersedeStaleProposalApproval } from "../proposal-invalidation.js";
import { workflowBuildPreview, enqueueMappedBuild } from "../workflow-build.js";

const GATE_PATH =
  /^\/api\/v1\/workflows\/([^/]+)\/versions\/([^/]+)\/gates\/(sources|dossier|plan|proposal|generation|workflow-build|source-study\/([^/]+))(?:\/(preview|commit))?$/u;

export function gateMethods(path: string): string | null {
  const match = GATE_PATH.exec(path);
  return match === null ? null : match[5] === undefined ? "GET, HEAD" : "POST";
}

export async function handleGate(input: AuthorizedRequest): Promise<void> {
  const {
    path,
    method,
    database,
    access,
    person,
    reply,
    request,
    dependencies,
    context,
  } = input;
  const match = GATE_PATH.exec(path)!;
  const methods = gateMethods(path)!;
  if (!methods.split(", ").includes(method))
    return reply.error(405, "invalid", "Method not allowed", {
      allow: methods,
    });
  const workflow = await readWorkflow(database, decodeURIComponent(match[1]));
  if (workflow === null) return reply.error(404, "invalid", "No such workflow");
  const capabilities = await workflowCapabilities(
    database,
    access,
    person,
    workflow,
  );
  if (!capabilities.read)
    return reply.error(403, "denied", "This workflow is outside your roles");
  const versionId = decodeURIComponent(match[2]);
  const skillId =
    match[4] === undefined ? undefined : decodeURIComponent(match[4]);
  const gate = skillId === undefined ? match[3] : studyGateName(skillId);
  let dossierComposition: DossierComposition | undefined;
  let mapped: Awaited<ReturnType<typeof workflowBuildPreview>> | undefined;
  const loadState = async (tx: Queryable) => {
    const current = await workflowCapabilities(tx, access, person, workflow);
    if (!current[gateCapability(gate)])
      throw new RequestError(403, "Gate authority changed");
    if (gate === "workflow-build")
      return (mapped = await workflowBuildPreview(
        tx,
        input.config,
        versionId,
        person.id,
      ));
    if (
      ["dossier", "plan", "proposal", "generation"].includes(gate) &&
      (await readWorkingRevision(tx, versionId))?.content.contract
    )
      throw new RequestError(409, "Build the candidate from the workflow map.");
    if (gate === "dossier") {
      const state = await dossierGateState(tx, versionId, person.id);
      dossierComposition = state.composition;
      return state;
    }
    return gate === "generation"
      ? generationGateState(tx, input.config, versionId, person.id)
      : gate === "proposal"
        ? proposalGateState(tx, input.config, versionId, person.id)
        : gate === "plan"
          ? planGateState(tx, versionId, person.id)
          : skillId === undefined
            ? sourcesGateState(tx, versionId)
            : sourceStudyGateState(tx, versionId, skillId);
  };
  if (
    !(await listWorkflowVersions(database, workflow.id)).some(
      (version) => version.id === versionId,
    )
  )
    return reply.error(404, "invalid", "No such workflow version");
  if (match[5] === undefined) {
    const confirmations = await readGateConfirmations(
      database,
      versionId,
      gate,
    );
    return reply.json(200, {
      confirmation: confirmations[0] ?? null,
      confirmations,
    });
  }
  if (!capabilities[gateCapability(gate)])
    return reply.error(
      403,
      "denied",
      gate === "workflow-build"
        ? "Only a signed-in Engineer can build a candidate"
        : gate === "generation"
          ? "Only a signed-in Engineer or Administrator confirms generation"
          : gate === "proposal"
            ? "Only a signed-in Workflow owner or Administrator approves a proposal"
            : gate === "plan"
              ? "Only a signed-in Workflow owner or Administrator approves a plan"
              : gate === "dossier"
                ? "Only a signed-in Workflow owner or Administrator approves a dossier"
                : "Only a signed-in Administrator or Engineer confirms a source or study gate",
    );
  const body = await readJsonBody(request);
  if (!body.ok) return reply.error(400, "invalid", body.message);
  const value = objectInput(body.value);
  if (match[5] === "preview") {
    if (Object.keys(value).length > 0)
      throw new RequestError(400, "The preview takes an empty object");
    const state = await database.transaction(async (tx) => {
      await tx.query(
        "select id from workflow_versions where id = $1 for no key update",
        [versionId],
      );
      const state = await loadState(tx);
      return {
        ...state,
        preview: await workflowDecisionPreview(
          tx,
          state.preview,
          person.id,
          dependencies.clock.now(),
        ),
      };
    });
    if (state.findings.length > 0)
      return reply.json(409, {
        error: { code: "rejected", message: state.findings[0]!.message },
        findings: state.findings,
        requestId: reply.requestId,
      });
    return reply.json(200, {
      preview: state.preview,
      ...(mapped && { plan: mapped.composition?.snapshot.plan.workflow }),
    });
  }
  if (
    Object.keys(value).some(
      (key) => !["confirmationHash", "requestId"].includes(key),
    ) ||
    typeof value.confirmationHash !== "string" ||
    !/^[a-f0-9]{64}$/u.test(value.confirmationHash) ||
    typeof value.requestId !== "string" ||
    !/^[A-Za-z0-9._-]{1,100}$/u.test(value.requestId)
  )
    throw new RequestError(
      400,
      "Quote confirmationHash and a client requestId of 1 to 100 letters, digits, dots, underscores, or hyphens",
    );
  const result = await commitGate(
    database,
    dependencies,
    context,
    versionId,
    gate,
    { confirmationHash: value.confirmationHash, requestId: value.requestId },
    loadState,
    gate === "workflow-build"
      ? async (tx, active) => {
          if (
            (active.decision?.bindingHash ===
              mapped?.preview.confirmationHash ||
              active.confirmationHash === value.confirmationHash) &&
            (
              await tx.query(
                "select 1 from workflow_jobs where generation_confirmation_id=$1 and status in ('queued','running')",
                [active.id],
              )
            ).rowCount
          )
            return false;
          await invalidateGate(
            tx,
            dependencies,
            context,
            versionId,
            gate,
            "A new build superseded the previous candidate",
            ["Engineer"],
          );
          return true;
        }
      : gate === "generation"
        ? async (tx) => {
            await invalidateGate(
              tx,
              dependencies,
              context,
              versionId,
              "generation",
              "A new explicit generation confirmation superseded the previous attempt",
              ["Engineer"],
            );
            return true;
          }
        : gate === "proposal"
          ? (tx, active, state) =>
              supersedeStaleProposalApproval(
                tx,
                dependencies,
                context,
                versionId,
                active,
                state,
              )
          : undefined,
    gate === "workflow-build"
      ? (tx, confirmation) =>
          enqueueMappedBuild(
            tx,
            dependencies,
            context,
            versionId,
            confirmation,
            mapped!,
          )
      : gate === "dossier"
        ? async (tx) => {
            if (dossierComposition)
              await storeApprovedWorkingDossier(
                tx,
                dependencies,
                context,
                versionId,
                dossierComposition,
              );
          }
        : undefined,
  );
  if (result.kind === "conflict")
    return reply.error(
      409,
      "conflict",
      "The gate or its bound records changed, or the request ID was already used; preview again",
    );
  if (result.kind === "rejected")
    return reply.json(409, {
      error: { code: "rejected", message: result.findings[0]!.message },
      findings: result.findings,
      requestId: reply.requestId,
    });
  return reply.json(200, result.result);
}
