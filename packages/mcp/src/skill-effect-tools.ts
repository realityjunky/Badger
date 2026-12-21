import { operationPath, workflowRoutes } from "@realityjunky/badger/operations";
import { randomUUID } from "node:crypto";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { BadgerApi } from "./api.js";
import { tool } from "./tools.js";

export function skillEffectsPath(input: {
  workflowId: string;
  versionId: string;
}) {
  return operationPath(workflowRoutes.effects, input);
}
export function skillEffectTools(api: BadgerApi, server: Server) {
  return [
    tool("skill_effect_reviews", async (args) => {
      if (!!args.skillId !== !!args.hash)
        throw new Error("Supply skillId and hash together.");
      return api.request(
        skillEffectsPath(args) +
          (args.skillId
            ? "?" +
              new URLSearchParams({ skillId: args.skillId, hash: args.hash! })
            : ""),
      );
    }),
    tool("edit_skill_effect_review", (args) => {
      if (args.save && (!args.previewHash || !args.instruction?.trim()))
        throw new Error(
          "To save, quote the preview hash and the person's instruction.",
        );
      const identity = { skillId: args.skillId, hash: args.hash };
      const changes = args.changes.map((row) => ({
        ...row,
        ...identity,
        reviewed: false,
        evidence: row.evidence.map((citation) => ({
          ...citation,
          ...identity,
        })),
      }));
      return api.request(
        skillEffectsPath(args) + (args.save ? "/save" : "/preview"),
        "POST",
        {
          ...identity,
          revision: args.revision,
          correctionId: args.correctionId,
          note: args.note,
          changes,
          previewHash: args.previewHash,
          instruction: args.instruction,
        },
      );
    }),
    tool("handoff_skill_effect_reviews", async (args) => {
      const result = await api.request<{
        handoffs: {
          path: string;
          uploader: string | null;
          ownUpload: boolean;
          count: number;
        }[];
      }>(skillEffectsPath(args) + "/handoff", "POST", {
        selection: args.selection,
      });
      const handoffs = result.handoffs.map((entry) => ({
        ...entry,
        url: api.url + entry.path,
      }));
      const personal = handoffs.find((entry) => entry.ownUpload);
      if (
        personal &&
        server.getClientCapabilities()?.elicitation?.url !== undefined
      )
        await server
          .elicitInput({
            mode: "url",
            message: `Review and personally confirm ${personal.count} Skill declaration sets.`,
            elicitationId: randomUUID(),
            url: personal.url,
          })
          .catch(() => undefined);
      return { handoffs };
    }),
  ];
}
