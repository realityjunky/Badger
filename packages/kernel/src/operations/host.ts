import { z } from "zod";
import {
  contract,
  envelope,
  hash,
  id,
  localFolder,
  publication,
  target,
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
) {
  return contract(
    "host." + name,
    "installer",
    input,
    output,
    "installPublished",
    confirmation,
    replay,
    ["hosts", "cli", "mcp"],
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
};

export const hostOperationNames = Object.values(hostOperations).map((op) =>
  op.id.slice(5),
);
