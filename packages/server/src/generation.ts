import { acceptWorkflowJob } from "./workflow-jobs.js";
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  createWorkflowKernel,
  canonicalHash,
  generateFromApprovedProposal,
  type AuthoringPlan,
} from "@realityjunky/badger";
import { recordAudit, type AuditWriteContext } from "./audit.js";
import { readGateConfirmations } from "./gates.js";
import { closeGateInbox } from "./inbox.js";
import { generationInputs } from "./packages.js";
import { requestLaneJobs } from "./authoring.js";
import { invalidateGeneratedPackage } from "./package-invalidation.js";
import { publicKernelMessage } from "./proposals.js";
import {
  type SourceCheckWorkerOptions,
  type WorkflowJob,
} from "./workflow-source.js";

/** All kernel writes are disposable until the package and exact Creator bytes commit. */
export async function runGeneration(
  options: SourceCheckWorkerOptions,
  job: WorkflowJob,
): Promise<WorkflowJob> {
  const { config, dependencies, workerId } = options;
  return acceptWorkflowJob(options, job, async (tx, complete) => {
    const finish = async (
      status: "succeeded" | "failed" | "cancelled",
      outcome: WorkflowJob["outcome"],
      error: string | null = null,
    ) => {
      await recordAudit(tx, dependencies, {
        actor: { personId: null, credential: { kind: "worker", id: workerId } },
        channel: "worker",
        action: `workflow_generation.${status}`,
        target: { type: "workflow_job", id: job.id },
        before: { revision: job.revision, hash: null },
        after: {
          revision: job.revision + 1,
          hash: outcome?.stateHash ?? null,
        },
        reason: error ?? "Generated the confirmed package scaffold",
        requestId: job.id,
      });

      return complete(status, outcome, error);
    };
    let inputs: Awaited<ReturnType<typeof generationInputs>>;
    try {
      inputs = await generationInputs(
        tx,
        config,
        job.workflowVersionId,
        job.requesterId,
      );
    } catch (error) {
      return finish(
        "failed",
        null,
        publicKernelMessage(
          config,
          error instanceof Error ? error.message : String(error),
        ),
      );
    }
    const { loaded, state, approval } = inputs;
    const mappedBuild =
      approval?.gate === "workflow-build" &&
      approval.id === job.generationConfirmationId;
    const confirmation = (
      await readGateConfirmations(
        tx,
        job.workflowVersionId,
        mappedBuild ? "workflow-build" : "generation",
      )
    ).find(
      (c) => c.id === job.generationConfirmationId && c.invalidatedAt === null,
    );
    if (
      (!mappedBuild && !inputs.current) ||
      !loaded ||
      !loaded.proposal.canInitialize ||
      loaded.serviceBlockers.length ||
      !confirmation ||
      confirmation.boundHashes.implementation !== inputs.implementation.hash ||
      (state?.hash ?? canonicalHash(null)) !== job.creatorStateHash ||
      approval?.id !== job.proposalConfirmationId ||
      loaded.plan.hash !== job.planVersionHash ||
      loaded.proposal.proposalHash !== job.proposalHash ||
      loaded.pinsHash !== job.pinsHash
    )
      return finish(
        "cancelled",
        null,
        "The initialized proposal, confirmation, or Creator state changed",
      );

    const namespace = `.badger/generations/${job.id}-${job.revision}`;
    const directory = path.join(loaded.root, namespace);
    const stateFile = path.join(
      directory,
      "states",
      `${loaded.proposal.name}.json`,
    );
    let generated: Awaited<ReturnType<typeof generateFromApprovedProposal>>;
    let stateJson: string;
    let stateHash: string;
    let authoringPlan: AuthoringPlan;
    try {
      await fs.rm(directory, { recursive: true, force: true });
      const kernel = createWorkflowKernel({
        projectRoot: loaded.root,
        stateNamespace: namespace,
      });
      await kernel.initializeState({
        planPath: loaded.planPath,
        proposalHash: job.proposalHash!,
        confirmed: true,
      });
      generated = await generateFromApprovedProposal({
        implementationFiles: inputs.implementation.files,
        projectRoot: loaded.root,
        name: loaded.proposal.name,
        stateNamespace: namespace,
        confirmed: true,
      });
      stateJson = await fs.readFile(stateFile, "utf8");
      stateHash = (await kernel.stateHash(loaded.proposal.name))!;
      authoringPlan = JSON.parse(
        await fs.readFile(generated.generated.authoringPlanPath, "utf8"),
      );
    } catch (error) {
      return finish(
        "failed",
        null,
        publicKernelMessage(
          config,
          error instanceof Error ? error.message : String(error),
        ),
      );
    }
    const context: AuditWriteContext = {
      personId: null,
      credential: { kind: "worker" as const, id: workerId },
      channel: "worker" as const,
      requestId: job.id,
    };
    await invalidateGeneratedPackage(
      tx,
      dependencies,
      context,
      job.workflowVersionId,
      "Package regeneration superseded later work",
    );
    await tx.query(
      `insert into workflow_packages (id, workflow_version_id, generation_job_id, generation_confirmation_id, plan_version_hash, proposal_hash, state_hash, scaffold_hash, package_path, inventory, authoring_plan, generated_at,implementation_files)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12,$13)`,
      [
        dependencies.ids.next(),
        job.workflowVersionId,
        job.id,
        job.generationConfirmationId,
        job.planVersionHash,
        job.proposalHash,
        stateHash,
        generated.generated.scaffoldHash,
        path
          .relative(loaded.root, generated.generated.packageRoot)
          .split(path.sep)
          .join("/"),
        JSON.stringify(generated.generated.inventory),
        JSON.stringify(authoringPlan),
        dependencies.clock.now(),
        JSON.stringify(inputs.implementation.files),
      ],
    );
    if (mappedBuild)
      await tx.query(
        `insert into workflow_kernel_states(workflow_version_id,plan_version_hash,proposal_hash,proposal_confirmation_id,initialized_job_id,state_namespace,state_json,hash,initialized_at)
       values($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict(workflow_version_id) do update set plan_version_hash=excluded.plan_version_hash,proposal_hash=excluded.proposal_hash,proposal_confirmation_id=excluded.proposal_confirmation_id,initialized_job_id=excluded.initialized_job_id,state_namespace=excluded.state_namespace,state_json=excluded.state_json,hash=excluded.hash,initialized_at=excluded.initialized_at,revision=workflow_kernel_states.revision+1`,
        [
          job.workflowVersionId,
          job.planVersionHash,
          job.proposalHash,
          job.proposalConfirmationId,
          job.id,
          namespace,
          stateJson,
          stateHash,
          dependencies.clock.now(),
        ],
      );
    else
      await tx.query(
        `update workflow_kernel_states set state_json = $2, hash = $3, state_namespace = $4, revision = revision + 1 where workflow_version_id = $1`,
        [job.workflowVersionId, stateJson, stateHash, namespace],
      );
    await tx.query(
      `update workflow_versions set stages = stages || jsonb_build_object('package','active',
      'evaluation',case when stages->>'evaluation' = 'todo' then 'todo' else 'invalidated' end,
      'review-publication',case when stages->>'review-publication' = 'todo' then 'todo' else 'invalidated' end),
      revision = revision + 1, updated_at = $2 where id = $1`,
      [job.workflowVersionId, dependencies.clock.now()],
    );
    await closeGateInbox(
      tx,
      job.workflowVersionId,
      "generation",
      dependencies.clock.now(),
    );
    if (mappedBuild) {
      const workflow = (
        await tx.query<{ workflow_id: string }>(
          "select workflow_id from workflow_versions where id=$1",
          [job.workflowVersionId],
        )
      ).rows[0]!;
      await requestLaneJobs(
        tx,
        config,
        dependencies,
        { personId: job.requesterId, workerId, requestId: job.id },
        workflow.workflow_id,
        job.workflowVersionId,
      );
    }
    return finish("succeeded", {
      status: "generated",
      blockers: [],
      stateHash,
      scaffoldHash: generated.generated.scaffoldHash,
    });
  });
}
