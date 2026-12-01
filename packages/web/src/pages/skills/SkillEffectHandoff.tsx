import { Alert, Button, Space, Spin } from "antd";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { readBasePath } from "../../app/paths.js";
import {
  QuestionnaireError,
  questionnaireRequest,
} from "../../api/questionnaire.js";
import type { ScriptEffectReviewRow } from "../../api/script-effects.js";
import { useI18n } from "../../i18n/I18nContext.js";
import { skillVersionPath } from "./versionDisplay.js";

interface Handoff {
  confirmationHash: string;
  confirmed: boolean;
  stale: boolean;
  nothingPending: boolean;
  count: number;
  sets: {
    name: string;
    skillId: string;
    hash: string;
    revision: number;
    current: boolean;
    samePin: boolean;
    currentHash: string | null;
    currentRevision: number;
    note: string;
    scripts: ScriptEffectReviewRow[];
  }[];
}
export function SkillEffectHandoff() {
  const { handoffId } = useParams(),
    { t, format } = useI18n();
  const navigate = useNavigate();
  const basePath = readBasePath(document),
    path = "/skill-effect-handoffs/" + encodeURIComponent(handoffId ?? "");
  const [view, setView] = useState<Handoff>(),
    [failure, setFailure] = useState<string>(),
    [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [nothingPending, setNothingPending] = useState(false);
  useEffect(() => {
    setView(undefined);
    setFailure(undefined);
    setNothingPending(false);
    const controller = new AbortController();
    void questionnaireRequest<Handoff>(
      basePath,
      path,
      "GET",
      undefined,
      controller.signal,
    ).then(
      (value) => {
        if (!controller.signal.aborted) setView(value);
      },
      (error: Error) => {
        if (!controller.signal.aborted) setFailure(error.message);
      },
    );
    return () => controller.abort();
  }, [basePath, path, reload]);
  async function refresh() {
    if (busy || view?.confirmationHash !== handoffId) return;
    setBusy(true);
    setFailure(undefined);
    try {
      const result = await questionnaireRequest<{
        id: string;
        nothingPending: boolean;
      }>(basePath, path + "/refresh", "POST", {});
      if (result.nothingPending) setNothingPending(true);
      else if (result.id === handoffId) setReload((count) => count + 1);
      else navigate("/skill-effect-reviews/" + result.id, { replace: true });
    } catch (error) {
      setFailure(error instanceof Error ? error.message : t("effects.failed"));
    } finally {
      setBusy(false);
    }
  }
  async function confirm() {
    if (
      !view ||
      busy ||
      view.stale ||
      view.confirmed ||
      view.confirmationHash !== handoffId
    )
      return;
    setBusy(true);
    setFailure(undefined);
    try {
      setView(
        await questionnaireRequest<Handoff>(
          basePath,
          path + "/confirm",
          "POST",
          { confirmed: true, confirmationHash: view.confirmationHash },
        ),
      );
    } catch (error) {
      if (error instanceof QuestionnaireError && error.status === 409)
        setReload((count) => count + 1);
      else
        setFailure(
          error instanceof Error ? error.message : t("effects.failed"),
        );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="pane main-pane"
      aria-label={t("page.skillEffectHandoff.title")}
    >
      <h1>{t("page.skillEffectHandoff.title")}</h1>
      {failure && <Alert type="error" showIcon title={failure} />}
      {!view && !failure && <Spin />}
      {view?.confirmed ? (
        <p role="status">
          {view.count === 1
            ? t("effects.handoffDoneOne")
            : format("effects.handoffDone", { count: view.count })}
        </p>
      ) : nothingPending || view?.nothingPending ? (
        <p role="status">{t("effects.allCurrentConfirmed")}</p>
      ) : (
        view && (
          <>
            <p>{t("effects.handoffHelp")}</p>
            {view.stale && (
              <Alert
                type="warning"
                showIcon
                title={t(
                  view.sets.every((set) => set.samePin)
                    ? "effects.reviewChanged"
                    : "effects.pinChanged",
                )}
                action={
                  view.sets.every((set) => set.samePin) ? (
                    <Button loading={busy} onClick={() => void refresh()}>
                      {t("effects.openUpdated")}
                    </Button>
                  ) : (
                    <Link to="/skills">{t("nav.skills")}</Link>
                  )
                }
              />
            )}
            {view.sets.map((set) => (
              <details key={set.skillId}>
                <summary>
                  {set.name} · {set.hash.slice(0, 12)} ·{" "}
                  {format("effects.reviewRevision", { revision: set.revision })}
                  {!set.current &&
                    (set.samePin && set.currentRevision !== set.revision
                      ? " · " +
                        format("effects.currentRevision", {
                          revision: set.currentRevision,
                        })
                      : " · " +
                        t(
                          set.samePin
                            ? "effects.revised"
                            : "effects.pinUpdated",
                        ))}
                </summary>
                <Link
                  to={
                    skillVersionPath(set.skillId, set.currentHash ?? set.hash) +
                    "?tab=effects"
                  }
                >
                  {t("effects.title")}
                </Link>
                {set.note && <p>{set.note}</p>}
                {set.scripts.map((row) => (
                  <article key={row.path}>
                    <h3>{row.path}</h3>
                    <p>
                      {row.effects.join(", ")} · {row.rationale}
                    </p>
                    {row.conditionalBehavior && (
                      <p>{row.conditionalBehavior}</p>
                    )}
                    {row.uncertainty && (
                      <p>
                        {row.uncertainty} {row.uncertaintyAnswer}
                      </p>
                    )}
                    <ul>
                      {row.evidence.map((citation, index) => (
                        <li key={index}>
                          <code>
                            {citation.path} · {citation.startLine}–
                            {citation.endLine}
                          </code>
                        </li>
                      ))}
                    </ul>
                  </article>
                ))}
              </details>
            ))}
            <Space>
              <Button
                type="primary"
                loading={busy}
                disabled={view.stale || view.confirmationHash !== handoffId}
                onClick={() => void confirm()}
              >
                {view.count === 1
                  ? t("effects.handoffConfirmOne")
                  : format("effects.handoffConfirm", { count: view.count })}
              </Button>
            </Space>
          </>
        )
      )}
    </section>
  );
}
