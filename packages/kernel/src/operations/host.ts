import { z } from "zod";
import { TRIAL_RUN_BOUNDS, trialRunReportSchema } from "../eval/trial-run.js";
import {
  contract,
  envelope,
  hash,
  id,
  localFolder,
  publication,
  target,
  type OperationAdapter,
  type OperationConfirmation,
  type OperationReplay,
} from "./contract.js";

export const hostConfirmationSchema = z.strictObject({
  digest: hash,
  confirmed: z.literal(true),
});
const plan = z
  .object({
    format: z.literal("badger-host-plan-v1"),
    preview: z
      .object({ digest: hash, action: z.enum(["install", "uninstall"]) })
      .passthrough(),
    input: envelope,
  })
  .passthrough();
const install = z
  .object({
    target,
    publication: z.object(publication),
    deploymentUrl: localFolder,
    snapshot: envelope,
  })
  .passthrough();
const installed = z
  .object({
    packageHash: hash,
    action: z.enum(["install", "uninstall"]),
    packageDirectory: localFolder,
  })
  .passthrough();
function host(
  name: string,
  input: z.ZodType,
  output: z.ZodType,
  confirmation: OperationConfirmation,
  replay: OperationReplay,
  options: {
    adapters?: OperationAdapter[];
    permission?: string;
  } = {},
) {
  return contract(
    "host." + name,
    "installer",
    input,
    output,
    options.permission ?? "installPublished",
    confirmation,
    replay,
    options.adapters ?? ["hosts", "cli", "mcp"],
  );
}
export const hostOperations = {
  previewInstall: host("preview-install", install, plan, "none", "read"),
  previewUninstall: host(
    "preview-uninstall",
    z.object({ target, workflowId: id }),
    plan,
    "none",
    "read",
  ),
  commitHostPlan: host(
    "commit",
    hostConfirmationSchema,
    installed,
    "preview-digest",
    "preview-once",
  ),
  agentInstall: host(
    "agent-install",
    z
      .object({
        target,
        publication: z.object(publication),
        url: localFolder,
        platform: z.enum(["windows", "posix"]),
      })
      .passthrough(),
    envelope,
    "explicit",
    "preview-once",
  ),
  trial: host(
    "trial",
    z
      .object({
        installed: localFolder,
        fixture: localFolder,
        out: localFolder,
        host: z.string().min(1).max(64).optional(),
        agentCommand: localFolder.optional(),
        args: z
          .array(z.string().max(TRIAL_RUN_BOUNDS.textBytes))
          .max(TRIAL_RUN_BOUNDS.argv)
          .optional(),
        timeoutSeconds: z
          .number()
          .int()
          .min(1)
          .max(TRIAL_RUN_BOUNDS.maxTimeoutSeconds)
          .optional(),
        keep: z.boolean().optional(),
        json: z.boolean().optional(),
      })
      .passthrough(),
    trialRunReportSchema,
    "none",
    "no-automatic-retry",
    { adapters: ["hosts", "cli"], permission: "runTrial" },
  ),
};

export const hostOperationNames = Object.values(hostOperations).map((op) =>
  op.id.slice(5),
);
