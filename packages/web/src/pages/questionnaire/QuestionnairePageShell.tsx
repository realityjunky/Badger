import {
  InfoCircleOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Checkbox,
  Input,
  InputNumber,
  Modal,
  Tooltip,
  Space,
  Tag,
} from "antd";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { GlobalSearch } from "../../shell/GlobalSearch.js";
import { skillVersionHref } from "../../api/questionnaire.js";
import { StageReviewGuidance } from "../../components/StageReviewGuidance.js";
import { ReloadRecordsButton } from "../../components/ReloadRecordsButton.js";
import { useI18n } from "../../i18n/I18nContext.js";
import { QuestionnaireSubjectPicker } from "./QuestionnaireSubjectPicker.js";
import { QuestionComposer } from "./QuestionComposer.js";
import { DraftingJobs } from "./DraftingJobs.js";
import { QuestionInspector } from "./QuestionInspector.js";
import { ConcernPanel } from "./ConcernPanel.js";
import { QuestionnaireLedger } from "./QuestionnaireLedger.js";
import { QuestionnaireTabs } from "./QuestionnaireTabs.js";
import { QuestionnaireQuestionList } from "./QuestionnaireQuestionList.js";
import { QuestionnaireQuestionDetail } from "./QuestionnaireQuestionDetail.js";
import { useQuestionnairePage } from "./useQuestionnairePage.js";

export function QuestionnairePageShell() {
  const { t } = useI18n();
  const page = useQuestionnairePage();
  const {
    basePath,
    connected,
    headingTarget,
    versions,
    skillVersions,
    selection,
    view,
    failure,
    search,
    setSearch,
    roundsCollapsed,
    setRoundsCollapsed,
    roundsContentId,
    busy,
    manualDraft,
    setManualDraft,
    newRound,
    setNewRound,
    roundTitle,
    setRoundTitle,
    questionSeed,
    setQuestionSeed,
    queueQuestions,
    setQueueQuestions,
    newConcern,
    setNewConcern,
    concernText,
    setConcernText,
    editing,
    setEditing,
    publication,
    setPublication,
    settings,
    setSettings,
    roundLimit,
    setRoundLimit,
    answerEditor,
    workflowSelection,
    skillSelection,
    workflowView,
    skillView,
    path,
    round,
    selected,
    selectedConcern,
    compose,
    reviewSuggestions,
    activeTab,
    askField,
    workingDossier,
    dossierFailure,
    reloadDossier,
    dossierFields,
    dossierContext,
    questionFields,
    showWorkingDossier,
    ownAnswer,
    submitted,
    versionQuery,
    queueRoundDraft,
    suggestionsQuery,
    groupId,
    dossierHref,
    sinceRound,
    reload,
    run,
    submitRound,
    openQuestion,
    changePanel,
    selectSubject,
    setSinceRound,
    openNewRoundDialog,
    openRoundLimitDialog,
    openConcernDialog,
    createRound,
    raiseConcern,
    reviewRound,
    publishRound,
    saveRoundLimit,
    prepareManualDraft,
  } = page;
  const concernId = page.concernId;
  const ledgerHistory =
    workflowView && path ? (
      <QuestionnaireLedger
        basePath={basePath}
        path={path}
        view={workflowView}
        sinceRound={sinceRound}
        showReadiness={!showWorkingDossier}
        onSinceRound={setSinceRound}
        onChanged={reload}
      />
    ) : null;

  return (
    <div className="page page-registry" data-testid="page-questionnaire">
      {headingTarget &&
        createPortal(
          <>
            <h1 className="top-bar-title">{t("page.questionnaire.title")}</h1>
            <GlobalSearch
              scope={{
                group: skillView?.skill.groupId ?? groupId ?? undefined,
                workflow: workflowSelection?.workflowId,
                version: workflowSelection?.versionId,
              }}
            />
          </>,
          headingTarget,
        )}
      <div className="questionnaire-toolbar">
        <QuestionnaireSubjectPicker
          workflows={versions}
          skills={skillVersions}
          selection={selection}
          onSelect={selectSubject}
        />
        {dossierHref && (
          <Link to={`${dossierHref}#dossier`}>{t("dossier.title")}</Link>
        )}
        {view && (
          <Tag>
            {t(
              compose
                ? "questionnaire.mode.engineer"
                : "questionnaire.mode.expert",
            )}
          </Tag>
        )}
        <span className="muted" role="status">
          {t(connected ? "questionnaire.live" : "questionnaire.polling")}
        </span>
        <Space size={2}>
          {workflowSelection && workflowView && (
            <StageReviewGuidance
              key={path}
              stage="questionnaire"
              subject={workflowSelection}
            />
          )}
          <ReloadRecordsButton
            onClick={() => {
              void reload();
              void reloadDossier();
            }}
          />
        </Space>
        {view?.capabilities.raiseConcern && (
          <Button onClick={openConcernDialog}>
            {t("questionnaire.raiseConcern")}
          </Button>
        )}
      </div>
      {failure && <Alert type="error" showIcon message={failure} />}
      {askField && dossierFailure && (
        <Alert
          type="error"
          showIcon
          title={dossierFailure}
          action={<ReloadRecordsButton onClick={() => void reloadDossier()} />}
        />
      )}
      {skillView && (
        <p className="muted">
          {skillView.groupName} · {skillView.skill.name} ·{" "}
          {skillView.subject.label && `${skillView.subject.label} · `}
          {skillView.subject.retiredAt &&
            `${t("questionnaire.retiredSkillVersion")} · `}
          <Link
            to={skillVersionHref(
              skillView.skill.id,
              skillView.subject.versionHash,
            )}
          >
            {skillView.subject.versionHash}
          </Link>
        </p>
      )}
      <QuestionnaireTabs
        key={path ?? "unselected"}
        activeTab={activeTab}
        onChange={changePanel}
        suggestions={
          workflowView && path && reviewSuggestions ? (
            <DraftingJobs
              key={path}
              basePath={basePath}
              path={path}
              jobsHref={`/questionnaire?${suggestionsQuery}`}
              view={workflowView}
              acceptStudyRecords={workingDossier?.legacy ?? false}
              onChanged={() => void reload()}
            />
          ) : undefined
        }
        records={
          workflowView && path ? (
            <section
              className="questionnaire-ledger"
              aria-label={t("ledger.records")}
              data-testid="questionnaire-ledger"
            >
              {dossierFailure && (
                <Alert
                  type="error"
                  showIcon
                  title={dossierFailure}
                  action={
                    <ReloadRecordsButton onClick={() => void reloadDossier()} />
                  }
                />
              )}
              {workingDossier?.legacy && <p>{t("ledger.legacyDescription")}</p>}
              <Tooltip title={t("ledger.recordsHelp")}>
                <Button
                  type="text"
                  className="questionnaire-records-help"
                  aria-label={t("ledger.aboutRecords")}
                  icon={<InfoCircleOutlined aria-hidden="true" />}
                />
              </Tooltip>
              {workingDossier && ledgerHistory}
            </section>
          ) : null
        }
      >
        <div className="questionnaire-reading-toolbar">
          <Button
            type="text"
            icon={
              roundsCollapsed ? (
                <MenuUnfoldOutlined aria-hidden="true" />
              ) : (
                <MenuFoldOutlined aria-hidden="true" />
              )
            }
            aria-expanded={!roundsCollapsed}
            aria-controls={roundsContentId}
            onClick={() => setRoundsCollapsed((value) => !value)}
          >
            {t(
              roundsCollapsed
                ? "questionnaire.showRounds"
                : "questionnaire.hideRounds",
            )}
          </Button>
          <QuestionInspector
            basePath={basePath}
            path={path}
            question={selected}
            concern={selectedConcern}
            view={view}
            active={activeTab === "questions"}
          />
        </div>
        <div
          className="questionnaire-layout"
          data-testid="questionnaire-layout"
          data-rounds-collapsed={roundsCollapsed}
        >
          <QuestionnaireQuestionList
            view={view}
            round={round}
            selected={selected}
            concernId={concernId}
            skillSelection={skillSelection !== null}
            compose={compose}
            workflowSettings={workflowView?.settings ?? null}
            search={search}
            onSearch={setSearch}
            roundsCollapsed={roundsCollapsed}
            roundsContentId={roundsContentId}
            versionQuery={versionQuery}
            onClearEditing={() => setEditing(null)}
            onNewRound={openNewRoundDialog}
            onOpenRoundLimit={(settings) =>
              openRoundLimitDialog(settings.roundSizeLimit, settings.revision)
            }
          />
          <section
            className="pane main-pane"
            data-testid="main-pane"
            aria-label={t("questionnaire.thread")}
          >
            {!!workflowView?.manualFindingQuestions?.length && !editing && (
              <section aria-label={t("finding.manual")}>
                <h3>{t("finding.manual")}</h3>
                <ul>
                  {workflowView.manualFindingQuestions.map((item) => (
                    <li key={item.id}>
                      {item.question}{" "}
                      {item.questionId ? (
                        <Link
                          to={
                            "/questionnaire/questions/" +
                            encodeURIComponent(item.questionId)
                          }
                        >
                          {t("finding.openManual")}
                        </Link>
                      ) : (
                        <Button onClick={() => setManualDraft(item)}>
                          {t("finding.prepareManual")}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <Modal
              title={t("finding.prepareManual")}
              open={!!manualDraft}
              confirmLoading={busy}
              okText={t("finding.prepareManual")}
              onCancel={() => setManualDraft(null)}
              onOk={prepareManualDraft}
            >
              <p>{manualDraft?.question}</p>
              <p>{t("finding.manualEffect")}</p>
              {failure && <Alert type="error" title={failure} />}
            </Modal>
            {view && path && compose && editing ? (
              <QuestionComposer
                key={
                  editing.question?.id ??
                  editing.concern?.id ??
                  `new:${editing.roundId}`
                }
                basePath={basePath}
                path={path}
                roundId={editing.roundId}
                question={editing.question}
                concern={editing.concern}
                seed={editing.seed}
                view={view}
                dossierFields={dossierFields}
                relatedWorkflows={
                  skillView
                    ? [
                        ...new Map(
                          versions.map(({ workflowId, workflowName }) => [
                            workflowId,
                            workflowName,
                          ]),
                        ),
                      ].map(([value, label]) => ({ value, label }))
                    : undefined
                }
                onSaved={openQuestion}
                onCancel={() => setEditing(null)}
              />
            ) : selectedConcern && workflowView && path ? (
              <ConcernPanel
                key={selectedConcern.id}
                basePath={basePath}
                path={path}
                concern={selectedConcern}
                view={workflowView}
                onChanged={() => void reload()}
                onQuestion={(roundId) =>
                  setEditing({ roundId, concern: selectedConcern })
                }
              />
            ) : (
              <QuestionnaireQuestionDetail
                view={view}
                path={path}
                basePath={basePath}
                round={round}
                selected={selected}
                compose={compose}
                busy={busy}
                publication={publication}
                questionFields={questionFields}
                dossierContext={dossierContext}
                dossierHref={dossierHref}
                ownAnswer={ownAnswer}
                submitted={submitted}
                skillVersions={skillVersions}
                answerEditor={answerEditor}
                reload={reload}
                onNewQuestion={(roundId) => setEditing({ roundId })}
                onEditQuestion={(question) =>
                  setEditing({ roundId: question.roundId, question })
                }
                onReviewRound={reviewRound}
                onSubmitRound={() => void run(submitRound)}
                onCancelPublication={() => setPublication(null)}
                onPublish={publishRound}
              />
            )}
          </section>
        </div>
      </QuestionnaireTabs>
      <Modal
        open={newConcern}
        title={t("questionnaire.raiseConcern")}
        okText={t("questionnaire.raiseConcern")}
        cancelText={t("common.cancel")}
        confirmLoading={busy}
        okButtonProps={{ disabled: !concernText.trim() || !path }}
        onCancel={() => {
          if (!busy) setNewConcern(false);
        }}
        onOk={raiseConcern}
      >
        <p>{t("questionnaire.concernHelp")}</p>
        {failure && <Alert type="error" showIcon message={failure} />}
        <label className="field-label" htmlFor="new-concern">
          {t("questionnaire.concernText")}
        </label>
        <Input.TextArea
          id="new-concern"
          value={concernText}
          maxLength={20000}
          autoSize={{ minRows: 4, maxRows: 12 }}
          disabled={busy}
          onChange={(event) => setConcernText(event.target.value)}
        />
      </Modal>
      <Modal
        open={newRound}
        title={t("questionnaire.newRound")}
        onCancel={() => {
          setNewRound(false);
          setQuestionSeed(undefined);
        }}
        confirmLoading={busy}
        okText={t("questionnaire.createRound")}
        cancelText={t("common.cancel")}
        okButtonProps={{ disabled: !roundTitle.trim() }}
        onOk={createRound}
      >
        <label className="field-label" htmlFor="round-title">
          {t("questionnaire.roundTitle")}
        </label>
        <Input
          id="round-title"
          value={roundTitle}
          maxLength={200}
          onChange={(event) => setRoundTitle(event.target.value)}
        />
        {!skillSelection && !questionSeed && (
          <>
            <p>
              <Checkbox
                checked={queueQuestions}
                onChange={(event) => setQueueQuestions(event.target.checked)}
              >
                {t("prompts.queueQuestions")}
              </Checkbox>
            </p>
            <p className="muted">{t("prompts.roundHelp")}</p>
          </>
        )}
      </Modal>
      <Modal
        open={settings}
        title={t("questionnaire.roundLimit")}
        onCancel={() => setSettings(false)}
        confirmLoading={busy}
        okText={t("questionnaire.saveLimit")}
        cancelText={t("common.cancel")}
        onOk={saveRoundLimit}
      >
        <label className="field-label" htmlFor="round-limit">
          {t("questionnaire.roundLimit")}
        </label>
        <InputNumber
          id="round-limit"
          min={1}
          precision={0}
          value={roundLimit}
          onChange={setRoundLimit}
        />
        <p>{t("questionnaire.limitHelp")}</p>
      </Modal>
    </div>
  );
}
