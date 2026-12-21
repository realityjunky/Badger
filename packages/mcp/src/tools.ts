import { operationPath, workflowRoutes } from "@realityjunky/badger/operations";
import { z } from "zod";
import {
  agentOperations,
  operationInput,
  type AgentOperationName,
  type AgentArguments,
  type OperationProfile,
} from "@realityjunky/badger/operations";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { randomUUID } from "node:crypto";
import type { BadgerApi } from "./api.js";
import { uploadSkillVersion } from "./upload.js";
import { uploadAttachment } from "./attachments.js";

export interface ExpertTool {
  profiles: readonly OperationProfile[];
  definition: Tool;
  permission?: string;
  run(args: unknown): Promise<unknown>;
}

import { measured } from "@realityjunky/badger/telemetry";
export function tool<Name extends AgentOperationName>(
  name: Name,
  run: (args: AgentArguments<Name>) => Promise<unknown>,
): ExpertTool {
  const operation = agentOperations[name];
  return {
    definition: {
      name,
      description: operation.description,
      inputSchema: z.toJSONSchema(operation.input) as Tool["inputSchema"],
      annotations: { readOnlyHint: operation.readOnly, openWorldHint: true },
    },
    permission: operation.requiredPermission,
    profiles: operation.profiles,
    run: (args) =>
      measured(
        {
          area: "mcp",
          operation: operation.id,
          revision: operation.schemaRevision,
        },
        () => run(operationInput(operation, args) as AgentArguments<Name>),
      ),
  };
}

export function questionnairePath(input: {
  workflowId: string;
  versionId: string;
}) {
  return operationPath(workflowRoutes.questionnaire, input);
}

interface QuestionView {
  questions: { id: string }[];
}

function currentAnswer({
  revisions: _history,
  ...answer
}: Record<string, unknown>) {
  return answer;
}

export function expertTools(api: BadgerApi, server: Server): ExpertTool[] {
  return [
    tool("answer_context", (args) =>
      api.request(
        `${questionnairePath(args)}/questions/${args.questionId}/prompt`,
      ),
    ),
    tool("whoami", () => api.request("/me")),
    tool("inbox", async (args) => {
      const query = new URLSearchParams({ limit: String(args.limit ?? 20) });
      if (args.cursor) query.set("cursor", args.cursor);
      const inbox = await api.request<{ items: { href: string }[] }>(
        `/me/inbox?${query}`,
      );
      return {
        ...inbox,
        items: inbox.items.map((item) => ({
          ...item,
          href: `${api.url}${item.href}`,
        })),
      };
    }),
    tool("my_questions", async (args) => {
      if (Boolean(args.workflowId) !== Boolean(args.versionId))
        throw new Error("Supply workflowId and versionId together");
      const query = new URLSearchParams();
      if (args.workflowId && args.versionId) {
        query.set("workflowId", args.workflowId);
        query.set("versionId", args.versionId);
      }
      return api.request(`/me/questions?${query}`);
    }),
    tool("save_answer", async (args) => {
      const { answer } = await api.request<{
        answer: Record<string, unknown>;
      }>(
        `${questionnairePath(args)}/questions/${args.questionId}/answer`,
        "PUT",
        {
          revision: args.revision,
          questionRevision: args.questionRevision,
          ...(args.text === undefined ? {} : { text: args.text }),
          ...(args.value === undefined ? {} : { value: args.value }),
          ...(args.attachments === undefined
            ? {}
            : { attachments: args.attachments }),
        },
      );
      return { answer: currentAnswer(answer) };
    }),
    tool("upload_attachment", (args) =>
      uploadAttachment(api, questionnairePath(args), args),
    ),
    tool("submit_answer", async (args) => {
      const { answers } = await api.request<{
        answers: Record<string, unknown>[];
      }>(
        `${questionnairePath(args)}/questions/${args.questionId}/submit`,
        "POST",
        { revision: args.revision, questionRevision: args.questionRevision },
      );
      return { answers: answers.map(currentAnswer) };
    }),
    tool("comment", (args) =>
      api.request(
        `${questionnairePath(args)}/questions/${args.questionId}/comments`,
        "POST",
        { text: args.text },
      ),
    ),
    tool("raise_concern", (args) =>
      api.request(`${questionnairePath(args)}/concerns`, "POST", {
        text: args.text,
      }),
    ),
    tool("upload_skill_version", (args) => uploadSkillVersion(api, args)),
    tool("open_dashboard", async (args) => {
      const view = await api.request<QuestionView>(questionnairePath(args));
      if (
        ["confirm", "acknowledge", "dispute"].includes(args.action) &&
        !args.questionId
      )
        throw new Error("Select the question to review");
      if (
        args.questionId &&
        !view.questions.some((q) => q.id === args.questionId)
      )
        throw new Error(
          "This question is outside the selected workflow version",
        );
      const url =
        args.action === "review_suggestions"
          ? `${api.url}/questionnaire?workflow=${encodeURIComponent(args.workflowId)}&version=${encodeURIComponent(args.versionId)}&panel=suggestions`
          : args.questionId
            ? `${api.url}/questionnaire/questions/${args.questionId}`
            : `${api.url}/workflows/${args.workflowId}/versions/${args.versionId}`;
      if (server.getClientCapabilities()?.elicitation?.url !== undefined) {
        // Host dismissal or failure never turns into a sign-off or loses the link.
        await server
          .elicitInput({
            mode: "url",
            message:
              "Review and complete this action yourself in the Badger dashboard.",
            elicitationId: randomUUID(),
            url,
          })
          .catch(() => undefined);
      }
      return {
        url,
        requiresPerson: true,
        message:
          "Sign in and review the action in the dashboard. The Agent has not signed off.",
      };
    }),
  ];
}
