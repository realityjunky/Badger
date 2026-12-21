import type { BadgerApi } from "./api.js";
import { questionnairePath, tool } from "./tools.js";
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
  return [
    tool("working_dossier_job", (args) => readWorkingDossierJob(api, args)),
    tool("working_dossier_sources", (args) => dossiers.sources(args)),
    tool("save_working_dossier", (args) => dossiers.save(args)),
    tool("edit_skill_files", async (args) => {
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
    }),
    tool("evaluation_status", async (args) => ({
      ...(await api.request<Record<string, unknown>>(
        `/workflows/${encodeURIComponent(args.workflowId)}/versions/${encodeURIComponent(args.versionId)}/evaluations`,
      )),
      dashboard: `${api.url}/evaluations?workflow=${encodeURIComponent(args.workflowId)}&version=${encodeURIComponent(args.versionId)}`,
    })),
    tool("list_jobs", async (args) => {
      await sessions.touchWorkflow(args);
      return api.request(jobsPath(args));
    }),
    tool("claim_job", (args) => claimJob(api, args, sessions)),
    tool("job_assessment", (args) => readJobAssessment(api, args)),
    tool("respond_to_finding", (args) => respondToJob(api, args, sessions)),
    tool("submit_job", (args) => finishJob(api, args, "submit", sessions)),
    tool("finish_job", (args) => finishJob(api, args, "finish", sessions)),
    tool("release_job", (args) => finishJob(api, args, "release", sessions)),
    tool("questionnaire", (args) => api.request(questionnairePath(args))),
    tool("ledger", (args) =>
      api.request(
        `${questionnairePath(args)}/ledger${args.sinceRound ? `?sinceRound=${encodeURIComponent(args.sinceRound)}` : ""}`,
      ),
    ),
    tool("readiness", (args) => readDossierReadiness(api, args)),
  ];
}
