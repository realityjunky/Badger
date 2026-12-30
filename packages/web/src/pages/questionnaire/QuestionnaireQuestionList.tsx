import {
  PlusOutlined,
  SearchOutlined,
  SettingOutlined,
} from "@ant-design/icons";
import { Button, Input, Space, Tag, Tooltip } from "antd";
import { Link } from "react-router-dom";
import type {
  Question,
  QuestionnaireView,
  Round,
} from "../../api/questionnaire.js";
import { useI18n } from "../../i18n/I18nContext.js";

export function QuestionnaireQuestionList({
  view,
  round,
  selected,
  concernId,
  skillSelection,
  compose,
  workflowSettings,
  search,
  onSearch,
  roundsCollapsed,
  roundsContentId,
  versionQuery,
  onClearEditing,
  onNewRound,
  onOpenRoundLimit,
}: {
  view: QuestionnaireView | null;
  round: Round | undefined;
  selected: Question | undefined;
  concernId: string | undefined;
  skillSelection: boolean;
  compose: boolean;
  workflowSettings: {
    revision: number;
    roundSizeLimit: number | null;
  } | null;
  search: string;
  onSearch(value: string): void;
  roundsCollapsed: boolean;
  roundsContentId: string;
  versionQuery: string;
  onClearEditing(): void;
  onNewRound(): void;
  onOpenRoundLimit(settings: {
    revision: number;
    roundSizeLimit: number | null;
  }): void;
}) {
  const { t } = useI18n();
  return (
    <section
      className="pane explorer-pane"
      data-testid="explorer-pane"
      aria-label={t("questionnaire.explorer")}
      id={roundsContentId}
      hidden={roundsCollapsed}
    >
      <header className="questionnaire-pane-header">
        <h2 className="pane-title">{t("questionnaire.rounds")}</h2>
        {compose && (
          <Space wrap>
            <Button
              size="small"
              icon={<PlusOutlined aria-hidden="true" />}
              onClick={onNewRound}
            >
              {t("questionnaire.newRound")}
            </Button>
            {workflowSettings && (
              <Tooltip
                title={t("questionnaire.roundLimit")}
                trigger={["hover", "focus"]}
              >
                <Button
                  type="text"
                  aria-label={t("questionnaire.roundLimit")}
                  icon={<SettingOutlined aria-hidden="true" />}
                  onClick={() => onOpenRoundLimit(workflowSettings)}
                />
              </Tooltip>
            )}
          </Space>
        )}
      </header>
      <Input
        allowClear
        prefix={<SearchOutlined aria-hidden="true" />}
        value={search}
        onChange={(event) => onSearch(event.target.value)}
        placeholder={t("questionnaire.searchQuestions")}
        aria-label={t("questionnaire.searchQuestions")}
        data-testid="question-search"
      />
      {!view?.rounds.length && (
        <p className="muted">{t("questionnaire.empty")}</p>
      )}
      <ol className="questionnaire-rounds">
        {view?.rounds.map((r) => (
          <li key={r.id}>
            <Link
              className="questionnaire-round-link"
              to={`/questionnaire?${versionQuery}&round=${encodeURIComponent(r.id)}`}
              onClick={onClearEditing}
              aria-current={round?.id === r.id ? "true" : undefined}
            >
              <span>
                {r.number}. {r.title}
              </span>
              <Tag>{t(`questionnaire.state.${r.state}`)}</Tag>
            </Link>
            <ol className="questionnaire-questions">
              {view.questions
                .filter(
                  (q) =>
                    q.roundId === r.id &&
                    (!search ||
                      `${q.text} ${q.topic}`
                        .toLowerCase()
                        .includes(search.toLowerCase())),
                )
                .map((q) => (
                  <li key={q.id}>
                    <Link
                      to={`/questionnaire/questions/${encodeURIComponent(q.id)}`}
                      aria-label={q.text}
                      aria-describedby={`question-meta-${q.id}`}
                      aria-current={selected?.id === q.id ? "page" : undefined}
                      onClick={onClearEditing}
                    >
                      <span>{q.text}</span>
                      <span
                        id={`question-meta-${q.id}`}
                        className="questionnaire-question-meta"
                      >
                        {t("questionnaire.priority")} {q.priority} ·{" "}
                        {t(`questionnaire.state.${q.state}`)}
                      </span>
                    </Link>
                  </li>
                ))}
            </ol>
          </li>
        ))}
      </ol>
      {!skillSelection && (
        <>
          <h2 className="pane-title">{t("questionnaire.concerns")}</h2>
          {!view?.concerns.length && (
            <p className="muted">{t("questionnaire.noConcerns")}</p>
          )}
          <ul className="questionnaire-concerns">
            {view?.concerns.map((concern) => (
              <li key={concern.id}>
                <Link
                  to={`/questionnaire/concerns/${encodeURIComponent(concern.id)}`}
                  aria-label={concern.text}
                  aria-describedby={`concern-meta-${concern.id}`}
                  aria-current={concern.id === concernId ? "page" : undefined}
                  onClick={onClearEditing}
                >
                  <span>{concern.text}</span>
                  <span
                    id={`concern-meta-${concern.id}`}
                    className="questionnaire-question-meta"
                  >
                    {t(`questionnaire.concernState.${concern.state}`)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
