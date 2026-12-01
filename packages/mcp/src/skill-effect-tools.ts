import { randomUUID } from "node:crypto";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SKILL_SCRIPT_SIDE_EFFECTS } from "@realityjunky/badger";
import { z } from "zod";
import type { BadgerApi } from "./api.js";
import { context, id, tool } from "./tools.js";

const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const pin = { skillId: id, hash };
const selection = {
  ...pin,
  revision: z.number().int().nonnegative(),
  correctionId: hash.optional(),
};
const text = z.string().max(8000);
const change = z.object({
  path: z.string().min(1).max(1024),
  effects: z.array(z.enum(SKILL_SCRIPT_SIDE_EFFECTS)),
  rationale: text,
  conditionalBehavior: text,
  uncertainty: text.nullable(),
  uncertaintyAnswer: text,
  evidence: z
    .array(
      z.object({
        path: z.string().min(1),
        fileHash: hash,
        startLine: z.number().int().min(1),
        endLine: z.number().int().min(1),
      }),
    )
    .max(50),
});
export function skillEffectsPath(input: {
  workflowId: string;
  versionId: string;
}) {
  return `/workflows/${encodeURIComponent(input.workflowId)}/versions/${encodeURIComponent(input.versionId)}/skill-effect-reviews`;
}
export function skillEffectTools(api: BadgerApi, server: Server) {
  return [
    tool(
      "skill_effect_reviews",
      "List the review state of every exact workflow pin. Skip confirmed and script-free pins. For a selected pin pass skillId and hash to see every inventoried script, saved recommendation, citation, clarification and open question. Read the pinned files and invoked helpers with working_dossier_sources. Present the effects, conditional behavior, evidence and recommended choices in chat. Discuss source-file changes separately with edit_skill_files.",
      { ...context, skillId: id.optional(), hash: hash.optional() },
      async (args) => {
        if (!!args.skillId !== !!args.hash)
          throw new Error("Supply skillId and hash together.");
        return api.request(
          skillEffectsPath(args) +
            (args.skillId
              ? "?" +
                new URLSearchParams({ skillId: args.skillId, hash: args.hash! })
              : ""),
        );
      },
      "compose",
      true,
    ),
    tool(
      "edit_skill_effect_review",
      "Preview changed script declarations for one exact version. Supply only changed rows, including helper citations and any answer in the person's own words. Show what changes, the reasons, conditions and unresolved questions in chat. After the person chooses, repeat with save=true, the returned previewHash and their exact instruction. This saves a versioned proposal; other rows are retained. Use a correction note for a previously confirmed set.",
      {
        ...context,
        ...selection,
        changes: z.array(change).min(1),
        note: text,
        save: z.boolean().default(false),
        previewHash: hash.optional(),
        instruction: text.optional(),
      },
      (args) => {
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
      },
      "compose",
    ),
    tool(
      "handoff_skill_effect_reviews",
      "On the person's instruction, collect the selected complete, saved revisions into one personal confirmation per responsible uploader. Return the direct review links. Present the result in this session; opening a link does not confirm it. Use skill_effect_reviews afterwards to check which versions were confirmed.",
      { ...context, selection: z.array(z.object(selection)).min(1).max(100) },
      async (args) => {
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
      },
      "compose",
    ),
  ];
}
