import { Alert, Button, Space, Spin } from "antd";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { readBasePath } from "../../app/paths.js";
import { questionnaireRequest } from "../../api/questionnaire.js";
import type { ScriptEffectReviewRow } from "../../api/script-effects.js";
import { useI18n } from "../../i18n/I18nContext.js";
import { skillVersionPath } from "./versionDisplay.js";

interface Handoff {
  confirmationHash: string;
  confirmed: boolean;
  stale: boolean;
  count: number;
  sets: {
    name: string;
    skillId: string;
    hash: string;
    revision: number;
    current: boolean;
    note: string;
    scripts: ScriptEffectReviewRow[];
  }[];
}
export function SkillEffectHandoff() {
  const { handoffId } = useParams(),
    { t, format } = useI18n();
  const basePath = readBasePath(document),
    path = "/skill-effect-handoffs/" + encodeURIComponent(handoffId ?? "");
  const [view, setView] = useState<Handoff>(),
    [failure, setFailure] = useState<string>(),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    setView(undefined);
    setFailure(undefined);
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
  }, [basePath, path]);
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
      setFailure(error instanceof Error ? error.message : t("effects.failed"));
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
      ) : (
        view && (
          <>
            <p>{t("effects.handoffHelp")}</p>
            {view.stale && (
              <Alert
                type="warning"
                showIcon
                title={t("effects.handoffStale")}
              />
            )}
            {view.sets.map((set) => (
              <details key={set.skillId}>
                <summary>
                  {set.name} · {set.hash.slice(0, 12)} ·{" "}
                  {format("effects.reviewRevision", { revision: set.revision })}
                </summary>
                <Link
                  to={skillVersionPath(set.skillId, set.hash) + "?tab=effects"}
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
