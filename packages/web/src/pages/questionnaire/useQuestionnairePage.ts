import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from "react-router-dom";
import {
  questionnairePath,
  readQuestionnaireView,
  skillVersionHref,
  questionnaireRequest,
  QuestionnaireError,
  type Question,
  type QuestionContent,
  type Concern,
  type QuestionnaireVersion,
  type QuestionnaireSubject,
  type SkillQuestionnaireOption,
  type QuestionnaireView,
  type Round,
  type RoundPreview,
} from "../../api/questionnaire.js";
import {
  workingDossierPath,
  type WorkingDossierField,
} from "../../api/working-dossier.js";
import { readBasePath } from "../../app/paths.js";
import { useI18n } from "../../i18n/I18nContext.js";
import { useLiveUpdates } from "../../live/LiveUpdatesContext.js";
import { useWorkingDossier } from "../working-dossier/useWorkingDossier.js";
import type { AnswerEditorHandle } from "./AnswerEditor.js";
import type { QuestionnaireTab } from "./QuestionnaireTabs.js";

function subjectQuery(subject: QuestionnaireSubject) {
  return new URLSearchParams(
    "skillId" in subject
      ? {
          skill: subject.skillId,
          skillVersion: subject.versionHash,
        }
      : { workflow: subject.workflowId, version: subject.versionId },
  ).toString();
}

export function useQuestionnairePage() {
  const { t } = useI18n();
  const { connected, notice } = useLiveUpdates();
  const basePath = readBasePath(document);
  const { questionId, concernId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const query = new URLSearchParams(location.search);
  const requestedWorkflowId = query.get("workflow");
  const requestedVersionId = query.get("version");
  const requestedSkillId = query.get("skill");
  const requestedSkillVersion = query.get("skillVersion");
  const [versions, setVersions] = useState<QuestionnaireVersion[]>([]);
  const [skillVersions, setSkillVersions] = useState<
    SkillQuestionnaireOption[]
  >([]);
  const [selection, setSelection] = useState<QuestionnaireSubject | null>(null);
  const [view, setView] = useState<QuestionnaireView | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [roundsCollapsed, setRoundsCollapsed] = useState(
    () => window.matchMedia("(max-width: 767px)").matches,
  );
  const roundsContentId = useId();
  const headingTarget = useOutletContext<HTMLDivElement | null>();
  const [busy, setBusy] = useState(false);
  const [manualDraft, setManualDraft] = useState<{
    id: string;
    findingId: string;
    question: string;
  } | null>(null);
  const [newRound, setNewRound] = useState(false);
  const [roundTitle, setRoundTitle] = useState("");
  const [questionSeed, setQuestionSeed] = useState<QuestionContent>();
  const [queueQuestions, setQueueQuestions] = useState(true);
  const [newConcern, setNewConcern] = useState(false);
  const [concernText, setConcernText] = useState("");
  const [editing, setEditing] = useState<{
    roundId: string;
    question?: Question;
    concern?: Concern;
    seed?: QuestionContent;
  } | null>(null);
  const [publication, setPublication] = useState<{
    round: Round;
    preview: RoundPreview;
  } | null>(null);
  const [settings, setSettings] = useState(false);
  const [roundLimit, setRoundLimit] = useState<number | null>(null);
  const [settingsRevision, setSettingsRevision] = useState(0);
  const answerEditor = useRef<AnswerEditorHandle>(null);
  const requestSequence = useRef(0);
  const workflowSelection =
    selection && "workflowId" in selection ? selection : null;
  const skillSelection = selection && "skillId" in selection ? selection : null;
  const workflowView = view && "workflow" in view ? view : null;
  const skillView = view && "subject" in view ? view : null;
  const activeSubjectId = workflowSelection?.versionId ?? skillView?.subject.id;
  const path = workflowSelection
    ? questionnairePath(
        workflowSelection.workflowId,
        workflowSelection.versionId,
      )
    : skillSelection
      ? `${skillVersionHref(skillSelection.skillId, skillSelection.versionHash)}/questionnaire`
      : null;

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const catalog = await questionnaireRequest<{
          versions: QuestionnaireVersion[];
          skillVersions?: SkillQuestionnaireOption[];
        }>(basePath, "/questionnaire", "GET", undefined, controller.signal);
        const recordId = questionId ?? concernId;
        const linked = recordId
          ? await questionnaireRequest<QuestionnaireSubject>(
              basePath,
              `/questionnaire/${questionId ? "questions" : "concerns"}/${encodeURIComponent(recordId)}`,
              "GET",
              undefined,
              controller.signal,
            )
          : null;
        if (controller.signal.aborted) return;
        setVersions(catalog.versions);
        const skills = catalog.skillVersions ?? [];
        setSkillVersions(skills);
        const defaultSkill = skills[0];
        const selected =
          linked ??
          (requestedSkillId && requestedSkillVersion
            ? {
                kind: "skill" as const,
                skillId: requestedSkillId,
                versionHash: requestedSkillVersion,
              }
            : (catalog.versions.find(
                (v) =>
                  v.workflowId === requestedWorkflowId &&
                  v.versionId === requestedVersionId,
              ) ??
              catalog.versions[0] ??
              (defaultSkill
                ? {
                    kind: "skill" as const,
                    skillId: defaultSkill.skillId,
                    versionHash: defaultSkill.versionHash,
                  }
                : null)));
        setSelection(selected);
      } catch (error) {
        if (!controller.signal.aborted) {
          setView(null);
          setSelection(null);
          setFailure(
            error instanceof Error ? error.message : t("questionnaire.failed"),
          );
        }
      }
    })();
    return () => controller.abort();
  }, [
    basePath,
    questionId,
    concernId,
    requestedWorkflowId,
    requestedVersionId,
    requestedSkillId,
    requestedSkillVersion,
  ]);

  const reload = useCallback(async () => {
    if (path === null) return null;
    const sequence = ++requestSequence.current;
    try {
      const loaded = await readQuestionnaireView(basePath, path);
      // A newer refresh owns the display, but this caller still needs its
      // records (for example, a submission awaiting its saved drafts).
      if (sequence !== requestSequence.current) return loaded;
      setView(loaded);
      setFailure(null);
      return loaded;
    } catch (error) {
      if (sequence === requestSequence.current) {
        if (
          error instanceof QuestionnaireError &&
          [401, 403, 404].includes(error.status)
        )
          setView(null);
        setFailure(
          error instanceof Error ? error.message : t("questionnaire.failed"),
        );
      }
      return null;
    }
  }, [basePath, path]);
  useEffect(() => {
    setView(null);
    setEditing(null);
    setPublication(null);
    void reload();
    return () => {
      requestSequence.current++;
    };
  }, [reload]);
  useEffect(() => {
    if (activeSubjectId && notice.versionIds.includes(activeSubjectId))
      void reload();
  }, [notice, activeSubjectId, reload]);
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) void reload();
    }, 10000);
    const focus = () => void reload();
    window.addEventListener("focus", focus);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", focus);
    };
  }, [reload]);

  const roundId = questionId
    ? view?.questions.find((q) => q.id === questionId)?.roundId
    : (query.get("round") ?? view?.rounds[0]?.id);
  const round = view?.rounds.find((r) => r.id === roundId);
  const selected = concernId
    ? undefined
    : questionId
      ? view?.questions.find((q) => q.id === questionId)
      : view?.questions.find((q) => q.roundId === roundId);
  const selectedConcern = view?.concerns.find((c) => c.id === concernId);
  const compose = view?.capabilities.compose === true;
  const reviewSuggestions = view?.capabilities.reviewSuggestions === true;
  const activeTab: QuestionnaireTab =
    !skillSelection && ["records", "ledger"].includes(query.get("panel") ?? "")
      ? "records"
      : query.get("panel") === "suggestions" && reviewSuggestions
        ? "suggestions"
        : "questions";
  const askField = query.get("askField");
  const dossierPath =
    workflowSelection &&
    workingDossierPath(
      workflowSelection.workflowId,
      workflowSelection.versionId,
    );
  const hasDossierTarget = selected?.targets.some(
    (target) => target.kind === "field" || target.kind === "interface",
  );
  const {
    dossier: workingDossier,
    failure: dossierFailure,
    reload: reloadDossier,
  } = useWorkingDossier(
    basePath,
    dossierPath,
    workflowSelection?.versionId,
    activeTab !== "questions" ||
      Boolean(askField || hasDossierTarget || editing),
  );
  const dossierFields = workingDossier?.projection.fields;
  const dossierContext =
    dossierPath && workingDossier
      ? {
          basePath,
          path: dossierPath,
          revision: workingDossier.revision,
          pins: workingDossier.pins,
        }
      : undefined;
  const questionFields =
    dossierFields?.filter((field) =>
      selected?.targets.some(
        (target) =>
          (target.kind === "field" && target.id === field.id) ||
          (target.kind === "interface" &&
            field.scope === "interface" &&
            target.id === field.owner),
      ),
    ) ?? [];
  const showWorkingDossier =
    workingDossier &&
    !workingDossier.legacy &&
    (workingDossier.available || workingDossier.revision > 0);
  const ownAnswer = view?.answers.find(
    (a) => a.questionId === selected?.id && a.personId === view.personId,
  );
  const submitted =
    view?.answers
      .filter((a) => a.questionId === selected?.id)
      .map((a) => ({
        ...a,
        revisions: a.revisions.filter((r) => r.state === "submitted"),
      }))
      .filter((a) => a.revisions.length > 0) ?? [];
  const versionQuery = selection ? subjectQuery(selection) : "";
  const queueRoundDraft = !skillSelection && !questionSeed && queueQuestions;
  const suggestionsQuery = new URLSearchParams(versionQuery);
  suggestionsQuery.set("panel", "suggestions");
  const groupId = query.get("group");
  if (groupId) suggestionsQuery.set("group", groupId);
  const changePanel = (tab: QuestionnaireTab) => {
    const parameters = new URLSearchParams(location.search);
    for (const [key, value] of new URLSearchParams(versionQuery))
      parameters.set(key, value);
    if (tab === "questions") parameters.delete("panel");
    else parameters.set("panel", tab);
    navigate({ pathname: location.pathname, search: parameters.toString() });
  };
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(
        error instanceof Error ? error.message : t("questionnaire.failed"),
      );
    } finally {
      setBusy(false);
    }
  };
  const submitRound = async () => {
    if (!view || !path || !round) return;
    if (
      selected?.canAnswer &&
      answerEditor.current &&
      !(await answerEditor.current.flush())
    )
      throw new Error(t("questionnaire.saveBeforeSubmit"));
    const current = await reload();
    if (!current) return;
    const inputs = [];
    for (const q of current.questions.filter(
      (q) => q.roundId === round.id && q.canAnswer,
    )) {
      const answer = current.answers.find(
        (a) => a.questionId === q.id && a.personId === current.personId,
      );
      if (!answer || answer.questionRevision !== q.revision)
        throw new Error(t("questionnaire.saveBeforeSubmit"));
      if (answer.state === "draft")
        inputs.push({
          questionId: q.id,
          questionRevision: q.revision,
          revision: answer.revision,
        });
    }
    if (inputs.length === 0) return;
    await questionnaireRequest(
      basePath,
      `${path}/rounds/${encodeURIComponent(round.id)}/submit`,
      "POST",
      { answers: inputs },
    );
    await reload();
  };
  const openQuestion = (question: Question) => {
    setEditing(null);
    navigate(`/questionnaire/questions/${encodeURIComponent(question.id)}`);
    void reload();
  };
  function startDossierQuestion(
    field: WorkingDossierField,
    handoffId?: string,
  ) {
    if (!view || !selection || !compose) return;
    const assignee = view.assignees.some(
      (person) => person.role === "Field expert",
    )
      ? "Field expert"
      : "Workflow owner";
    const handoff = handoffId
      ? workingDossier?.content.interfaces[handoffId]
      : undefined;
    const citations = handoff
      ? [
          ...handoff.producerEvidence,
          ...handoff.consumerEvidence,
          ...(field.content?.evidence ?? []),
        ]
      : (field.content?.evidence ?? []);
    const seed: QuestionContent = {
      text: "",
      topic: field.topic,
      rationale: field.blocker ?? field.content?.reason ?? "",
      targets: handoffId
        ? [{ kind: "interface", id: handoffId }]
        : [{ kind: "field", id: field.id }],
      assignees: [{ kind: "role", role: assignee }],
      evidence: citations
        .filter((locator) =>
          workingDossier?.pins.some(
            (pin) =>
              pin.skillId === locator.skillId && pin.hash === locator.hash,
          ),
        )
        .map(({ skillId, hash, path, startLine, endLine }) => ({
          skillId,
          versionHash: hash,
          path,
          startLine,
          endLine,
        })),
      priority: 10,
    };
    const draft = view.rounds.find((round) => round.state === "draft");
    if (!draft) {
      setQuestionSeed(seed);
      setRoundTitle(t("workingDossier.questionRound"));
      setNewRound(true);
      navigate(`/questionnaire?${versionQuery}`, { replace: true });
      return;
    }
    setEditing({ roundId: draft.id, seed });
    navigate(
      `/questionnaire?${versionQuery}&round=${encodeURIComponent(draft.id)}`,
      { replace: true },
    );
  }

  const dossierHref = workflowSelection
    ? `/workflows/${encodeURIComponent(workflowSelection.workflowId)}/versions/${encodeURIComponent(workflowSelection.versionId)}`
    : undefined;

  // Follow old shared editor links while keeping historical round comparisons accessible.
  useEffect(() => {
    if (query.get("panel") !== "ledger" || !dossierHref || !workingDossier)
      return;
    const params = new URLSearchParams(location.search);
    if (showWorkingDossier && !params.has("sinceRound")) {
      const field = params.get("dossierField");
      navigate(
        {
          pathname: dossierHref,
          search: field
            ? new URLSearchParams({ dossierField: field }).toString()
            : "",
          hash: "#dossier",
        },
        { replace: true },
      );
    } else {
      params.set("panel", "records");
      navigate({ search: params.toString() }, { replace: true });
    }
  }, [location.search, dossierHref, workingDossier, navigate]);

  useEffect(() => {
    if (
      !askField ||
      !workingDossier ||
      !workflowView ||
      workflowView.version.id !== requestedVersionId
    )
      return;
    const field = workingDossier.projection.fields.find(
      ({ id }) => id === askField,
    );
    if (
      compose &&
      field &&
      workingDossier.editable &&
      workingDossier.available
    ) {
      startDossierQuestion(field, query.get("askHandoff") ?? undefined);
    } else {
      setFailure(t("workingDossier.editUnavailable"));
      navigate(`/questionnaire?${versionQuery}`, { replace: true });
    }
  }, [askField, workingDossier, workflowView, requestedVersionId]);

  const selectSubject = (subject: QuestionnaireSubject) => {
    const parameters = new URLSearchParams(subjectQuery(subject));
    if ("workflowId" in subject && activeTab !== "questions")
      parameters.set("panel", activeTab);
    navigate(`/questionnaire?${parameters}`);
  };
  const setSinceRound = (id: string | null) => {
    const parameters = new URLSearchParams(location.search);
    if (id) parameters.set("sinceRound", id);
    else parameters.delete("sinceRound");
    navigate({ pathname: location.pathname, search: parameters.toString() });
  };
  const openNewRoundDialog = () => {
    setNewRound(true);
    setRoundTitle("");
    setQuestionSeed(undefined);
  };
  const openRoundLimitDialog = (limit: number | null, revision: number) => {
    setRoundLimit(limit);
    setSettingsRevision(revision);
    setSettings(true);
  };
  const openConcernDialog = () => {
    setConcernText("");
    setNewConcern(true);
  };
  const createRound = () =>
    void run(async () => {
      const result = await questionnaireRequest<{ round: Round }>(
        basePath,
        `${path}/rounds`,
        "POST",
        {
          title: roundTitle,
          draftQuestions: queueRoundDraft,
        },
      );
      setNewRound(false);
      if (questionSeed)
        setEditing({ roundId: result.round.id, seed: questionSeed });
      setQuestionSeed(undefined);
      navigate(
        `/questionnaire?${versionQuery}&round=${encodeURIComponent(result.round.id)}${queueRoundDraft ? "&panel=suggestions" : ""}`,
      );
      await reload();
    });
  const raiseConcern = () =>
    void run(async () => {
      const { concern } = await questionnaireRequest<{ concern: Concern }>(
        basePath,
        `${path}/concerns`,
        "POST",
        { text: concernText },
      );
      setNewConcern(false);
      navigate(`/questionnaire/concerns/${encodeURIComponent(concern.id)}`);
      await reload();
    });
  const reviewRound = () => {
    if (!round || !path) return;
    void run(async () => {
      const result = await questionnaireRequest<{ preview: RoundPreview }>(
        basePath,
        `${path}/rounds/${encodeURIComponent(round.id)}/publish-preview`,
      );
      setPublication({
        round,
        preview: result.preview,
      });
    });
  };
  const publishRound = () =>
    void run(async () => {
      if (!publication || !path) return;
      await questionnaireRequest(
        basePath,
        `${path}/rounds/${encodeURIComponent(publication.round.id)}/publish`,
        "POST",
        {
          confirmed: true,
          confirmationHash: publication.preview.confirmationHash,
        },
      );
      setPublication(null);
      await reload();
    });
  const saveRoundLimit = () =>
    void run(async () => {
      await questionnaireRequest(basePath, `${path}/settings`, "PUT", {
        revision: settingsRevision,
        roundSizeLimit: roundLimit,
      });
      setSettings(false);
      await reload();
    });
  const prepareManualDraft = () =>
    void run(async () => {
      if (!manualDraft || !workflowView) return;
      const endpoint =
        "/workflows/" +
        encodeURIComponent(workflowView.workflow.id) +
        "/versions/" +
        encodeURIComponent(workflowView.version.id) +
        "/package/findings";
      const { hash } = await questionnaireRequest<{ hash: string }>(
        basePath,
        endpoint,
      );
      const draft = await questionnaireRequest<{
        questionId: string;
      }>(basePath, endpoint, "POST", {
        action: "ask-expert",
        findingId: manualDraft.findingId,
        manualId: manualDraft.id,
        confirmed: true,
        hash,
        requestId: crypto.randomUUID(),
      });
      setManualDraft(null);
      navigate(
        "/questionnaire/questions/" + encodeURIComponent(draft.questionId),
      );
    });

  return {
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
    concernId,
    round,
    selected,
    selectedConcern,
    compose,
    reviewSuggestions,
    activeTab,
    askField,
    dossierPath,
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
    sinceRound: query.get("sinceRound"),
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
  };
}
