import { z } from "zod";
import type { BadgerApi } from "./api.js";
import { context, id, questionnairePath, tool } from "./tools.js";
import {
  claimJob,
  finishJob,
  jobsPath,
  readJobAssessment,
  respondToJob,
} from "./jobs.js";
import type { LocalDraftingSessions } from "./drafting-sessions.js";
import {
  readDossierReadiness,
  readWorkingDossierJob,
  type LocalWorkingDossiers,
} from "./working-dossier.js";

export function engineerTools(
  api: BadgerApi,
  sessions: LocalDraftingSessions,
  dossiers: LocalWorkingDossiers,
) {
  const job = { ...context, jobId: id };
  const localFolder = z.string().min(1).max(4096);
  const folder = { ...job, folder: localFolder };
  return [
    tool(
      "working_dossier_job",
      "Read the current working Semantic dossier job for an exact workflow version, including checked Skill pins, the edit schema, reviewed answers, instructions, and the dashboard review link.",
      context,
      (args) => readWorkingDossierJob(api, args),
      "compose",
      true,
    ),
    tool(
      "working_dossier_sources",
      "Prepare a private folder with the job's exact pinned files. Quote dossier.pinsHash from working_dossier_job. An optional localSourceRoot holds folders named for each Skill. Supply localSkillRoots keyed by Skill ID for specific folders. Locally verified files and pinned files fetched from Badger are returned with their hashes. Read the returned localPath values without executing the files.",
      {
        ...context,
        pinsHash: z.string().regex(/^[a-f0-9]{64}$/u),
        localSourceRoot: localFolder.optional(),
        localSkillRoots: z.record(id, localFolder).optional(),
      },
      (args) => dossiers.sources(args),
      "compose",
    ),
    tool(
      "save_working_dossier",
      "Save a partial workflow map with its source evidence, executable node contracts and route bindings. Use the job's schema, revision and pinsHash. Supply the edit inline or write edit.json in your working_dossier_sources folder. Reuse editId and body for retries. On conflict read the current job and reconcile your edits. Return the mapping review link.",
      {
        ...context,
        edit: z.record(z.string(), z.unknown()).optional(),
        folder: localFolder.optional(),
      },
      (args) => dossiers.save(args),
      "compose",
    ),
    tool(
      "edit_skill_files",
      "On the Engineer's instruction, preview or save a new immutable version of a Skill pinned by this workflow. Provide the current pin hash and UTF-8 file changes. A null content deletes the named file. Saving preserves the workflow pin until separately adopted.",
      {
        ...context,
        skillId: id,
        baseHash: z.string().length(64),
        changes: z
          .array(
            z.object({
              path: z.string().min(1).max(400),
              content: z.string().max(262144).nullable(),
            }),
          )
          .min(1)
          .max(100),
        save: z.boolean().default(false),
      },
      async (args) => {
        const scope = await api.request<{
          pins: { skillId: string; hash: string }[];
        }>(
          `/workflows/${encodeURIComponent(args.workflowId)}/versions/${encodeURIComponent(args.versionId)}`,
        );
        if (
          !scope.pins.some(
            (pin) => pin.skillId === args.skillId && pin.hash === args.baseHash,
          )
        )
          throw new Error(
            "Read this workflow's current Skill pin before editing.",
          );
        const root = "/skills/" + encodeURIComponent(args.skillId);
        const edit = {
          baseHash: args.baseHash,
          changes: args.changes.map((change) => ({
            ...change,
            content:
              change.content === null
                ? null
                : Buffer.from(change.content, "utf8").toString("base64"),
          })),
        };
        const { preview } = await api.request<{
          preview: { hash: string; confirmationHash: string };
        }>(root + "/upload-preview", "POST", edit);
        if (!args.save) return { preview };
        return api.request(root + "/versions", "POST", {
          ...edit,
          confirmed: true,
          expectedHash: preview.hash,
          confirmationHash: preview.confirmationHash,
        });
      },
      "compose",
    ),
    tool(
      "evaluation_status",
      "Read evaluation jobs, progress, immutable report history, and kernel publication readiness for a workflow version. Starting an evaluation requires the person to confirm in the dashboard.",
      context,
      async (args) => ({
        ...(await api.request<Record<string, unknown>>(
          `/workflows/${encodeURIComponent(args.workflowId)}/versions/${encodeURIComponent(args.versionId)}/evaluations`,
        )),
        dashboard: `${api.url}/evaluations?workflow=${encodeURIComponent(args.workflowId)}&version=${encodeURIComponent(args.versionId)}`,
      }),
      "compose",
      true,
    ),
    tool(
      "list_jobs",
      "List drafting jobs and their current suggestions. Read currentResultHash and currentResultPath for the latest saved draft. result and resultHash preserve the immutable first submission; later edits are in review.result and review.resultHash. Never diagnose a failed update by comparing only the original resultHash.",
      context,
      async (args) => {
        await sessions.touchWorkflow(args);
        return api.request(jobsPath(args));
      },
      "compose",
      true,
    ),
    tool(
      "claim_job",
      "Claim a queued job or unclaimed suggestions when the user asks. Always read the latest revision first. Write the latest saved suggestions, context, schema and pinned files to a new private folder. After finish, release, disconnect or 30 minutes without job activity, claim again and read the new folder; never reuse an old result.json as the current draft.",
      { ...job, revision: z.number().int().min(1) },
      (args) => claimJob(api, args, sessions),
      "compose",
    ),
    tool(
      "job_assessment",
      "Read the server's assessment of the latest saved revision, reported issues, questions, prior answers and instructions. Present questions in chat by default. For an external decision, pass since=assessmentHash and waitSeconds (at most 25) to wait briefly. Resume by job ID after disconnect.",
      {
        ...job,
        since: z.string().length(64).optional(),
        waitSeconds: z.number().int().min(0).max(25).optional(),
      },
      (args) => readJobAssessment(api, args),
      "compose",
      true,
    ),
    tool(
      "respond_to_finding",
      "Act on the Engineer's explicit instruction in this conversation. Quote assessmentHash, observationId and findingId from job_assessment and reuse requestId and the original assessmentHash for retries. Read job_assessment after a change. For answer or instruct send the user's exact words. Use defer only when the Engineer asks for manual handling in Questionnaire. revise-lane queues the owning authoring lane's revision. implement requests the assigned package change, including a lane revision for a lane finding. verify requests a bounded verification. Claim the returned job in this chat. Supply the claim folder while the job is claimed. For a submitted or superseded report you may continue discussing its current findings by job ID without the old folder. On an implementation job save-working-files saves the exact submitted patch to the server's working package and invalidates the old candidate.",
      {
        ...job,
        folder: localFolder.optional(),
        action: z.enum([
          "answer",
          "defer",
          "instruct",
          "implement",
          "revise-lane",
          "verify",
          "save-working-files",
        ]),
        assessmentHash: z.string().length(64),
        requestId: id,
        observationId: z.string().length(64).optional(),
        findingId: id.optional(),
        text: z.string().min(1).max(20000).optional(),
      },
      (args) => respondToJob(api, args, sessions),
      "compose",
    ),
    tool(
      "submit_job",
      "Read, validate and save result.json while keeping this session's claim. savedDraft reports the stored hash, content path and claim state; submittedResultHash identifies the parsed file sent. Original result/resultHash stay unchanged; later drafts are in job.review.result with job.currentResultHash. Repeat for follow-up changes. Read the assessment immediately and present issues, suggestions and questions in chat. Keep the claim until the Engineer asks to hand off. A person accepts separately in the dashboard.",
      folder,
      (args) => finishJob(api, args, "submit", sessions),
      "compose",
    ),
    tool(
      "finish_job",
      "When the Engineer explicitly asks to hand off the latest assessed draft, release this session's exclusive claim and hand the latest saved suggestions to the dashboard. Other people can then edit or claim the job again. This never accepts suggestions. Submit unsaved result.json changes first.",
      { ...folder, assessmentHash: z.string().length(64).optional() },
      (args) => finishJob(api, args, "finish", sessions),
      "compose",
    ),
    tool(
      "release_job",
      "End this session's claim when the user asks. Saved suggestions become available for review and another claim; a job without suggestions returns to the queue. Supply the local folder returned by claim_job.",
      folder,
      (args) => finishJob(api, args, "release", sessions),
      "compose",
    ),
    tool(
      "questionnaire",
      "Read the questionnaire for a workflow version, including draft questions, submitted answers, and suggestions.",
      context,
      (args) => api.request(questionnairePath(args)),
      "compose",
      true,
    ),
    tool(
      "ledger",
      "Read the questionnaire's five-part ledger and changes since an optional published round.",
      { ...context, sinceRound: id.optional() },
      (args) =>
        api.request(
          `${questionnairePath(args)}/ledger${args.sinceRound ? `?sinceRound=${encodeURIComponent(args.sinceRound)}` : ""}`,
        ),
      "compose",
      true,
    ),
    tool(
      "readiness",
      "Read readiness blockers by topic for the current Semantic dossier revision.",
      context,
      (args) => readDossierReadiness(api, args),
      "compose",
      true,
    ),
  ];
}
