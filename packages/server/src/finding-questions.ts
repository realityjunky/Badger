import {
  canonicalHash,
  WORKING_DOSSIER_FIELDS,
  type AuthoringLaneFinding,
} from "@realityjunky/badger";
import type { Queryable } from "./database/database.js";
import type { FindingRow, Observation } from "./findings.js";
import { RequestError } from "./http/errors.js";

interface QuestionSource {
  findingId: string;
  workRevision: number;
  question: string;
}
export interface FindingResponse extends QuestionSource {
  id: string;
  personId: string;
  action: "answer" | "defer" | "instruct";
  text: string | null;
  fieldId: string | null;
  pinsHash: string | null;
  observationId: string;
  jobId: string;
}
export interface FormalQuestion extends QuestionSource {
  roundId: string;
  questionId: string;
  state: string;
}
type FindingRevision = Pick<FindingRow, "id" | "dismissal" | "work_revision">;

export function findingFieldId(target?: string) {
  const field = WORKING_DOSSIER_FIELDS.workflow.find(
    (item) => target === "/topics/" + item.key,
  );
  if (field) return "workflow/workflow/" + field.key;
  return target && /^(workflow|skill|node|interface)\//u.test(target)
    ? target
    : null;
}

// A suggested finding keeps the first report's disposition. Only a reviewed
// disposition overrides the wording and route of later observations.
export function findingPrompt(
  finding: AuthoringLaneFinding,
  record?: FindingRow,
) {
  const disposition = record?.reviewed
    ? record.disposition
    : finding.disposition;
  const acceptance = disposition?.acceptance ?? finding.problem;
  const question =
    [acceptance, finding.fix, finding.problem]
      .map((text) => text?.match(/^[\s\S]*[?？]/u)?.[0]?.trim())
      .find(Boolean) ?? acceptance;
  return { disposition, question };
}

function questionKey({ findingId, workRevision, question }: QuestionSource) {
  return canonicalHash([findingId, workRevision, question]);
}

// An instruction applies to the whole finding. Only replies to the same
// question supersede each other, even when a revised report repeats it.
function latestResponses(history: FindingResponse[]) {
  const latest = new Map<string, FindingResponse>();
  for (const entry of history) {
    if (entry.action !== "instruct") latest.set(questionKey(entry), entry);
  }
  return [...latest.values()];
}

export function questionHistory(
  record: FindingRevision | undefined,
  question: string,
  view: { conversation: FindingResponse[]; questions: FormalQuestion[] } | null,
) {
  const matches = (entry: QuestionSource) =>
    entry.findingId === record?.id &&
    entry.workRevision === record.work_revision;
  const conversation =
    view?.conversation.filter(
      (entry) =>
        matches(entry) &&
        (entry.action === "instruct" || entry.question === question),
    ) ?? [];
  const reply = conversation
    .filter((entry) => entry.action !== "instruct")
    .at(-1);
  const formal = view?.questions.find(
    (entry) => matches(entry) && entry.question === question,
  );
  return { conversation, reply, formal };
}

export async function findingConversation(
  tx: Queryable,
  versionId: string,
): Promise<FindingResponse[]> {
  // Legacy replies could quote the first observation in a group. Recover only
  // pre-review wording. If timestamps tie, preserve the recorded wording.
  const { rows } = await tx.query<
    FindingResponse & { source: AuthoringLaneFinding | null }
  >(
    `select e.id, e.finding_id as "findingId", e.person_id as "personId",
       e.payload->>'action' as action, e.payload->>'text' as text, e.payload->>'question' as question,
       e.payload->>'fieldId' as "fieldId", e.payload->>'pinsHash' as "pinsHash",
       (e.payload->>'workRevision')::int as "workRevision",
       e.payload->>'observationId' as "observationId", e.payload->>'jobId' as "jobId",
       o.finding as source
     from finding_events e join authoring_findings f on f.id=e.finding_id
     left join finding_observations o on o.id=e.payload->>'observationId'
       and o.job_id=e.payload->>'jobId' and o.workflow_version_id=f.workflow_version_id
       and e.payload->>'questionSource' is null and e.payload->>'action' in ('answer','defer')
       and e.payload->>'workRevision'='1'
       and not exists (
         select 1 from finding_events r where r.finding_id=e.finding_id
           and r.kind in ('reviewed','dismiss','reopen') and r.created_at <= e.created_at
       )
     where f.workflow_version_id=$1 and e.kind='agent-conversation'
     order by (e.payload->>'sequence')::int,e.created_at,e.id`,
    [versionId],
  );
  return rows.map(({ source, ...response }) => {
    if (source?.disposition?.route === "question")
      response.question = findingPrompt(source).question;
    return response;
  });
}

// Editing a formal Question must keep the link to its original wording.
async function readFindingQuestions(tx: Queryable, versionId: string) {
  return (
    await tx.query<FormalQuestion>(
      `select e.finding_id as "findingId", e.payload->>'roundId' as "roundId",
         q.id as "questionId", (e.payload->>'workRevision')::int as "workRevision",
         q.state, original.content->>'text' as question
       from finding_events e join questions q on q.id=e.payload->>'questionId'
       join question_revisions original on original.question_id=q.id and original.revision=1
       join authoring_findings f on f.id=e.finding_id
       where f.workflow_version_id=$1 and e.kind='question-drafted'
       order by e.created_at,e.id`,
      [versionId],
    )
  ).rows;
}

function manualFindingQuestions(
  findings: FindingRevision[],
  conversation: FindingResponse[],
  questions: FormalQuestion[],
) {
  const revisions = new Map(
    findings
      .filter((item) => !item.dismissal)
      .map((item) => [item.id, item.work_revision]),
  );
  const drafts = new Map(questions.map((q) => [questionKey(q), q]));
  return latestResponses(conversation).flatMap((entry) => {
    if (
      entry.action !== "defer" ||
      revisions.get(entry.findingId) !== entry.workRevision
    )
      return [];
    const question = drafts.get(questionKey(entry));
    if (
      question &&
      ["confirmed", "withdrawn", "deferred", "followed-up"].includes(
        question.state,
      )
    )
      return [];
    return [{ ...entry, questionId: question?.questionId ?? null }];
  });
}

export async function readFindingDiscussion(
  tx: Queryable,
  versionId: string,
  findings: FindingRevision[],
) {
  const questions = await readFindingQuestions(tx, versionId);
  const conversation = await findingConversation(tx, versionId);
  return {
    questions,
    conversation,
    manualQuestions: manualFindingQuestions(findings, conversation, questions),
  };
}

export async function readManualFindingQuestions(
  tx: Queryable,
  versionId: string,
) {
  const conversation = await findingConversation(tx, versionId);
  if (!conversation.some(({ action }) => action === "defer")) return [];
  const findings = await tx.query<FindingRevision>(
    "select id, dismissal, work_revision from authoring_findings where workflow_version_id = $1",
    [versionId],
  );
  return manualFindingQuestions(
    findings.rows,
    conversation,
    await readFindingQuestions(tx, versionId),
  );
}

export function mapChatAnswers(history: FindingResponse[], pinsHash: string) {
  return latestResponses(history).flatMap((entry) =>
    entry.action === "answer" &&
    entry.fieldId &&
    entry.text &&
    entry.pinsHash === pinsHash
      ? [{ id: entry.id, fieldId: entry.fieldId, text: entry.text }]
      : [],
  );
}

export interface QuestionChoice {
  question: string;
  authority: string;
  fieldId: string | null;
  observationId?: string;
  manualId?: string;
  questionId?: string;
}

// The dashboard and the confirmed command use the same set of choices.
// A deferral can outlive the report that raised it.
export function questionChoices(
  item: FindingRow,
  observations: (Observation & { current: boolean; finding_ids: string[] })[],
  manual: ReturnType<typeof manualFindingQuestions>,
  questions: FormalQuestion[],
) {
  const choices = new Map<string, QuestionChoice>();
  for (const observation of observations) {
    if (!observation.current || !observation.finding_ids.includes(item.id))
      continue;
    const { disposition, question } = findingPrompt(observation.finding, item);
    if (disposition?.route === "question" && !choices.has(question))
      choices.set(question, {
        question,
        authority: disposition.authority,
        fieldId: findingFieldId(disposition.target),
        observationId: observation.id,
      });
  }
  for (const entry of manual) {
    if (entry.findingId !== item.id || !item.disposition) continue;
    const source = observations.find((o) => o.id === entry.observationId);
    const disposition =
      source && findingPrompt(source.finding, item).disposition;
    choices.set(entry.question, {
      question: entry.question,
      authority: disposition?.authority ?? item.disposition.authority,
      fieldId: entry.fieldId,
      manualId: entry.id,
    });
  }
  for (const formal of questions) {
    if (
      formal.findingId === item.id &&
      formal.workRevision === item.work_revision
    ) {
      const choice = choices.get(formal.question);
      if (choice) choice.questionId = formal.questionId;
    }
  }
  return [...choices.values()];
}

export function selectQuestion(
  choices: QuestionChoice[],
  value: Record<string, unknown>,
) {
  const matching = choices.filter(
    (entry) =>
      (value.manualId === undefined || entry.manualId === value.manualId) &&
      (value.observationId === undefined ||
        entry.observationId === value.observationId),
  );
  if (matching.length !== 1)
    throw new RequestError(
      409,
      matching.length
        ? "Choose the specific question to draft for this finding."
        : "This question changed. Reload the current finding.",
    );
  return matching[0];
}
