import { Button, Modal, Space } from "antd";
import type {
  QuestionnaireView,
  Round,
  RoundPreview,
} from "../../api/questionnaire.js";
import { useI18n } from "../../i18n/I18nContext.js";
import { AnswerTypeDetails } from "./AnswerTypeDetails.js";

export function QuestionnaireRoundPanel({
  round,
  view,
  compose,
  busy,
  publication,
  onNewQuestion,
  onReviewRound,
  onSubmitRound,
  onCancelPublication,
  onPublish,
}: {
  round: Round | undefined;
  view: QuestionnaireView | null;
  compose: boolean;
  busy: boolean;
  publication: { round: Round; preview: RoundPreview } | null;
  onNewQuestion(roundId: string): void;
  onReviewRound(): void;
  onSubmitRound(): void;
  onCancelPublication(): void;
  onPublish(): void;
}) {
  const { t } = useI18n();
  return (
    <>
      <header className="questionnaire-pane-header">
        <h2 className="pane-title">
          {round?.title ?? t("questionnaire.thread")}
        </h2>
        <Space wrap>
          {compose && round?.state === "draft" && (
            <>
              <Button onClick={() => onNewQuestion(round.id)}>
                {t("questionnaire.newQuestion")}
              </Button>
              <Button
                disabled={
                  busy || !view?.questions.some((q) => q.roundId === round.id)
                }
                onClick={onReviewRound}
              >
                {t("questionnaire.reviewRound")}
              </Button>
            </>
          )}
          {round?.state === "published" &&
            view?.questions.some(
              (q) => q.roundId === round.id && q.canAnswer,
            ) && (
              <Button loading={busy} onClick={onSubmitRound}>
                {t("questionnaire.submitRound")}
              </Button>
            )}
        </Space>
      </header>
      <Modal
        open={publication !== null}
        title={t("questionnaire.reviewRound")}
        onCancel={onCancelPublication}
        confirmLoading={busy}
        okText={t("questionnaire.publishRound")}
        cancelText={t("common.cancel")}
        onOk={onPublish}
      >
        <p>{t("questionnaire.publishHelp")}</p>
        <ol>
          {publication?.preview.questions.map((q) => (
            <li key={q.id}>
              {q.text} · {q.priority}
              <AnswerTypeDetails type={q.answerType} />
            </li>
          ))}
        </ol>
      </Modal>
    </>
  );
}
