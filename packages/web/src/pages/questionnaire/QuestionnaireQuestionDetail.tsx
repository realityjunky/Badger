import { Button, Tag } from "antd";
import type { RefObject } from "react";
import { Link } from "react-router-dom";
import type {
  Answer,
  Question,
  QuestionnaireView,
  Round,
  RoundPreview,
  SkillQuestionnaireOption,
} from "../../api/questionnaire.js";
import type { WorkingDossierField } from "../../api/working-dossier.js";
import { useI18n } from "../../i18n/I18nContext.js";
import type { EvidenceContext } from "../working-dossier/DossierEvidence.js";
import { DossierFieldValue } from "../working-dossier/DossierFields.js";
import { AnswerContent } from "./AnswerContent.js";
import { AnswerEditor, type AnswerEditorHandle } from "./AnswerEditor.js";
import { QuestionThread } from "./QuestionThread.js";
import { QuestionnaireResolutionPanel } from "./QuestionnaireResolutionPanel.js";
import { QuestionnaireRoundPanel } from "./QuestionnaireRoundPanel.js";

export function QuestionnaireQuestionDetail({
  view,
  path,
  basePath,
  round,
  selected,
  compose,
  busy,
  publication,
  questionFields,
  dossierContext,
  dossierHref,
  ownAnswer,
  submitted,
  skillVersions,
  answerEditor,
  reload,
  onNewQuestion,
  onEditQuestion,
  onReviewRound,
  onSubmitRound,
  onCancelPublication,
  onPublish,
}: {
  view: QuestionnaireView | null;
  path: string | null;
  basePath: string;
  round: Round | undefined;
  selected: Question | undefined;
  compose: boolean;
  busy: boolean;
  publication: { round: Round; preview: RoundPreview } | null;
  questionFields: WorkingDossierField[];
  dossierContext: EvidenceContext | undefined;
  dossierHref: string | undefined;
  ownAnswer: Answer | undefined;
  submitted: Answer[];
  skillVersions: SkillQuestionnaireOption[];
  answerEditor: RefObject<AnswerEditorHandle | null>;
  reload(): Promise<unknown>;
  onNewQuestion(roundId: string): void;
  onEditQuestion(question: Question): void;
  onReviewRound(): void;
  onSubmitRound(): void;
  onCancelPublication(): void;
  onPublish(): void;
}) {
  const { t, format, locale } = useI18n();
  return (
    <>
      <QuestionnaireRoundPanel
        round={round}
        view={view}
        compose={compose}
        busy={busy}
        publication={publication}
        onNewQuestion={onNewQuestion}
        onReviewRound={onReviewRound}
        onSubmitRound={onSubmitRound}
        onCancelPublication={onCancelPublication}
        onPublish={onPublish}
      />
      {selected ? (
        <>
          <article className="questionnaire-record">
            <h3>{selected.text}</h3>
            <Tag>{t(`questionnaire.state.${selected.state}`)}</Tag>
            <p>{selected.rationale}</p>
            {dossierContext && questionFields.length > 0 && (
              <div className="working-dossier-field-list">
                {questionFields.map((field) => (
                  <section className="working-dossier-field" key={field.id}>
                    <h4>
                      {field.ownerLabel} · {field.label}
                    </h4>
                    <DossierFieldValue field={field} context={dossierContext} />
                    <Link
                      to={`${dossierHref}?dossierField=${encodeURIComponent(field.id)}#dossier`}
                    >
                      {t("workingDossier.openField")}
                    </Link>
                  </section>
                ))}
              </div>
            )}
            {compose &&
              (!selected.resolvedAt || selected.state === "confirmed") && (
                <Button onClick={() => onEditQuestion(selected)}>
                  {t("questionnaire.editQuestion")}
                </Button>
              )}
          </article>
          <div className="questionnaire-answers">
            {submitted.map((a) => (
              <article className="questionnaire-answer" key={a.personId}>
                <h3>
                  {format("questionnaire.answerFrom", {
                    name: a.personName,
                  })}
                </h3>
                <p className="muted">
                  {new Date(a.revisions.at(-1)!.createdAt).toLocaleString(
                    locale,
                  )}{" "}
                  ·{" "}
                  {t(
                    a.revisions.at(-1)!.channel === "mcp"
                      ? "questionnaire.channel.agent"
                      : "questionnaire.channel.web",
                  )}
                  {a.revisions.at(-1)!.agentHost
                    ? ` (${a.revisions.at(-1)!.agentHost})`
                    : ""}
                </p>
                <AnswerContent
                  answer={a.revisions.at(-1)!}
                  type={
                    selected.revisions.find(
                      (r) => r.revision === a.questionRevision,
                    )?.answerType
                  }
                  basePath={basePath}
                  path={path!}
                />
              </article>
            ))}
          </div>
          {path && view && (
            <QuestionnaireResolutionPanel
              question={selected}
              view={view}
              path={path}
              basePath={basePath}
              reload={reload}
              skillVersions={skillVersions}
            />
          )}
          {selected.canAnswer && path && view && (
            <AnswerEditor
              key={`answer:${selected.id}`}
              ref={answerEditor}
              basePath={basePath}
              path={path}
              question={selected}
              answer={ownAnswer}
              personId={view.personId}
              attachmentLimits={view.attachmentLimits}
              disabled={busy}
              onSubmitted={() => void reload()}
            />
          )}
          {path && view && (
            <QuestionThread
              key={`thread:${selected.id}`}
              basePath={basePath}
              path={path}
              questionId={selected.id}
              view={view}
              onChanged={() => void reload()}
            />
          )}
        </>
      ) : (
        <p className="empty-state">
          {t(
            view
              ? "questionnaire.selectQuestion"
              : "questionnaire.chooseVersion",
          )}
        </p>
      )}
    </>
  );
}
