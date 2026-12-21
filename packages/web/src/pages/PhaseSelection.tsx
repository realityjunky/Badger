import { useState } from "react";
import { useI18n } from "../i18n/I18nContext.js";
import type { Run } from "../api/runs.js";
export function PhaseSelection({ runs }: { runs: Run[] }) {
  const { t } = useI18n();
  const [selection, setSelection] = useState<string[]>([]);
  const candidates = runs.filter(
    (run) =>
      run.continuation?.phaseEntry?.count === 0 &&
      run.continuation.disposition === "done" &&
      !run.needsRecovery &&
      !run.integrityFindings.length &&
      !run.continuation.snapshotCompacted,
  );
  if (!candidates.length) return null;
  const selected = candidates.filter((run) => selection.includes(run.id));
  const first = selected[0];
  const compatible = (run: Run) =>
    !first ||
    (run.workflowId === first.workflowId &&
      run.publicationId === first.publicationId &&
      run.testRun === first.testRun &&
      run.agentHost === first.agentHost &&
      run.personId === first.personId &&
      run.packageHash === first.packageHash);
  const ids = selected.map((run) => run.localRunId).sort();
  return (
    <details>
      <summary>{t("phase.select")}</summary>
      <p>{t("phase.check")}</p>
      <fieldset>
        <legend>{t("phase.sources")}</legend>
        {candidates.map((run) => (
          <div key={run.id}>
            <label>
              <input
                type="checkbox"
                checked={selection.includes(run.id)}
                disabled={
                  !compatible(run) ||
                  (!selection.includes(run.id) && selected.length >= 32)
                }
                onChange={(event) =>
                  setSelection(
                    event.target.checked
                      ? [...selected.map((item) => item.id), run.id]
                      : selection.filter((id) => id !== run.id),
                  )
                }
              />
              {run.localRunId} · {run.hostLabel} · {run.publicationId}
            </label>
          </div>
        ))}
      </fieldset>
      {first &&
        selected.every(compatible) &&
        new Set(ids).size === ids.length && (
          <>
            <p>{t("phase.command")}</p>
            <code style={{ overflowWrap: "anywhere" }}>
              {JSON.stringify({
                workflowId: first.workflowId,
                publicationId: first.publicationId,
                packageHash: first.packageHash,
                testRun: first.testRun,
                handoffSources: ids,
              })}
            </code>
          </>
        )}
    </details>
  );
}
