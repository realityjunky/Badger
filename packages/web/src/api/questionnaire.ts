export {
  ContractError as QuestionnaireError,
  request as questionnaireRequest,
} from "./client.js";
import { request as questionnaireRequest } from "./client.js";
import {
  answerAttachmentSchema,
  answerRevisionSchema,
  answerSchema,
  answerTypeSchema,
  answerValueSchema,
  commentRevisionSchema,
  concernOutcomeSchema,
  concernSchema,
  confirmedFactSchema,
  questionCommentSchema,
  questionContentSchema,
  questionSchema,
  questionnaireViewSchema,
  resolutionSchema,
  roundSchema,
  skillQuestionnaireVersionSchema,
  skillQuestionnaireViewSchema,
  workflowQuestionnaireViewSchema,
} from "@realityjunky/badger";
import type { z } from "zod";

export type AnswerType = z.infer<typeof answerTypeSchema>;
export type AnswerValue = z.infer<typeof answerValueSchema>;
export type AnswerAttachment = z.infer<typeof answerAttachmentSchema>;
export type QuestionContent = z.infer<typeof questionContentSchema>;
export type Question = z.infer<typeof questionSchema>;
export type Round = z.infer<typeof roundSchema>;
export type AnswerRevision = z.infer<typeof answerRevisionSchema>;
export type Answer = z.infer<typeof answerSchema>;
export type CommentRevision = z.infer<typeof commentRevisionSchema>;
export type QuestionComment = z.infer<typeof questionCommentSchema>;
export type ConcernOutcome = z.infer<typeof concernOutcomeSchema>;
export type Concern = z.infer<typeof concernSchema>;
export type ConcernDecision = { revision: number } & (
  | { outcome: "question"; roundId: string; question: QuestionContent }
  | { outcome: "fact-source" }
  | { outcome: "declined"; reason: string }
);
export interface ConcernResolutionPreview {
  concern: Concern;
  decision: ConcernDecision;
  confirmationHash: string;
}
export interface ConcernResolutionResult {
  concern: Concern;
  question: Question | null;
}
export type WorkflowQuestionnaireView = z.infer<
  typeof workflowQuestionnaireViewSchema
>;
export type SkillQuestionnaireVersion = z.infer<
  typeof skillQuestionnaireVersionSchema
>;
export type SkillQuestionnaireOption = SkillQuestionnaireVersion & {
  skillName: string;
  groupName: string;
  baseHashes: string[];
};
export type SkillQuestionnaireView = z.infer<
  typeof skillQuestionnaireViewSchema
>;
export type QuestionnaireView = z.infer<typeof questionnaireViewSchema>;
export type QuestionnaireSubject =
  | { workflowId: string; versionId: string }
  | { kind: "skill"; skillId: string; versionHash: string };

export function skillVersionCaption(
  hash: string,
  label: string | null | undefined,
) {
  return [label, hash.slice(0, 12)].filter(Boolean).join(" · ");
}

export function skillVersionHref(skillId: string, hash: string) {
  return `/skills/${encodeURIComponent(skillId)}/versions/${encodeURIComponent(hash)}`;
}

export interface QuestionnaireVersion {
  workflowId: string;
  workflowName: string;
  versionId: string;
  number: number;
  semanticVersion?: string | null;
}
export interface RoundPreview {
  confirmationHash: string;
  questions: {
    id: string;
    text: string;
    priority: number;
    answerType?: AnswerType;
  }[];
}

export function questionnairePath(workflowId: string, versionId: string) {
  return `/workflows/${encodeURIComponent(workflowId)}/versions/${encodeURIComponent(versionId)}/questionnaire`;
}

export function readQuestionnaireView(basePath: string, path: string) {
  return questionnaireRequest<QuestionnaireView>(
    basePath,
    `${path}?includeSuggestions=false`,
  );
}

export type Resolution = z.infer<typeof resolutionSchema>;
export type ConfirmedFact = z.infer<typeof confirmedFactSchema>;
