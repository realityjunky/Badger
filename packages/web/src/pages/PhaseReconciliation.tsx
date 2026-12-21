import { useState } from "react";
import { admissionObservation } from "@realityjunky/badger/operations";
import type { WorkflowContinuation } from "@realityjunky/badger/workflow-runtime";
import { useI18n } from "../i18n/I18nContext.js";

export function PhaseReconciliation({ run }: { run: WorkflowContinuation }) {
  const { t } = useI18n();
  const [kept, setKept] = useState<string[]>([]);
  const entry = run.phaseEntry;
  if (!entry || entry.count < 2) return null;
  const observations = run.visits
    .flatMap((visit) => visit.outcomes)
    .filter(
      (outcome) =>
        outcome.status === "succeeded" &&
        outcome.evidence?.phaseAdmission !== undefined,
    );
  if (!observations.length) return null;
  const parsed = admissionObservation.safeParse(
    observations[0].evidence?.phaseAdmission,
  );
  if (
    observations.length !== 1 ||
    !parsed.success ||
    parsed.data.previewHash !== entry.previewHash ||
    parsed.data.entryPointId !== entry.entryPointId ||
    parsed.data.sources.length !== entry.count
  )
    return <p role="alert">{t("phase.incomplete")}</p>;
  const { sources, reconciliation } = parsed.data;
  const conflicts = reconciliation.conflicts;
  if (!conflicts.length) return null;
  const recorded = run.visits.some((visit) =>
    visit.outcomes.some(
      (outcome) =>
        outcome.status === "succeeded" &&
        outcome.evidence?.phaseDispositions !== undefined,
    ),
  );
  const complete = conflicts.every((conflict) =>
    kept.includes(conflict.boundary),
  );
  return (
    <section aria-label={t("phase.conflicts")}>
      <h3>{t("phase.conflicts")}</h3>
      <p>{recorded ? t("phase.retained") : t("phase.resolve")}</p>
      {conflicts.map(({ boundary, variants }) => (
        <fieldset
          key={boundary}
          style={{ minWidth: 0, overflowWrap: "anywhere" }}
        >
          <legend>{boundary}</legend>
          <ul>
            {sources.map(({ runId, bundleHash }, index) => (
              <li key={bundleHash}>
                <strong>{runId}</strong> ·{" "}
                <code>{variants[index] ?? t("phase.absent")}</code>
              </li>
            ))}
          </ul>
          {!recorded && (
            <label>
              <input
                type="checkbox"
                checked={kept.includes(boundary)}
                onChange={(event) =>
                  setKept(
                    event.target.checked
                      ? [...kept, boundary]
                      : kept.filter((item) => item !== boundary),
                  )
                }
              />{" "}
              {t("phase.keep")} · {boundary}
            </label>
          )}
        </fieldset>
      ))}
      {!recorded && complete && (
        <>
          <p>{t("phase.forward")}</p>
          <code style={{ overflowWrap: "anywhere" }}>
            {JSON.stringify({
              phaseDispositions: conflicts.map((conflict) => ({
                ...conflict,
                disposition: "keep-distinct",
              })),
            })}
          </code>
        </>
      )}
    </section>
  );
}
