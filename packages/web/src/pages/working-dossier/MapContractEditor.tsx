import { Alert, Button, Input, Space } from "antd";
import { useMemo, useState } from "react";
import {
  isNodeSkillPrefix,
  NODE_SKILL_NAME_LIMIT,
  previewNodeSkillNames,
} from "@realityjunky/badger/workflow-names";
import type {
  WorkingDossierView,
  WorkflowMapContract,
} from "@realityjunky/badger";
import { useI18n } from "../../i18n/I18nContext.js";
import { useDossierEdit } from "./useDossierEdit.js";
import type { EvidenceContext } from "./DossierEvidence.js";

function parseContract(text: string): WorkflowMapContract | undefined {
  try {
    const value = JSON.parse(text);
    if (
      value?.nodes &&
      typeof value.nodes === "object" &&
      !Array.isArray(value.nodes)
    )
      return value;
  } catch {
    return undefined;
  }
}

export function MapContractEditor({
  workflowName,
  dossier,
  context,
  onSaved,
  onReload,
}: {
  workflowName: string;
  dossier: WorkingDossierView;
  context: EvidenceContext;
  onSaved(view: WorkingDossierView): void;
  onReload(): Promise<void>;
}) {
  const { t, format } = useI18n();
  const editor = useDossierEdit(dossier, context, onSaved, onReload);
  const seed = dossier.approvedPlanSeed;
  const initial = dossier.content.contract ??
    seed?.edit?.contract ?? {
      nodes: Object.fromEntries(
        Object.entries(dossier.content.nodes)
          .filter(([, node]) => node.kind === "node")
          .map(([id]) => [
            id,
            { kind: "action", outputSchemas: [], guardrails: [] },
          ]),
      ),
      outputSchemas: [],
    };
  const [text, setText] = useState(() => JSON.stringify(initial, null, 2));
  const contract = useMemo(() => parseContract(text), [text]);
  const prefix = contract?.nodeSkillPrefix;
  const preview =
    contract &&
    previewNodeSkillNames(
      workflowName,
      contract,
      dossier.pins.map((pin) => pin.name),
    );
  const longest = preview?.longest;
  const problem =
    prefix !== undefined && !isNodeSkillPrefix(prefix)
      ? t("mapping.prefixInvalid")
      : preview?.collision
        ? format("mapping.prefixCollision", { name: preview.collision })
        : longest && longest.length > NODE_SKILL_NAME_LIMIT
          ? t("mapping.prefixLong")
          : undefined;

  function changePrefix(next: string) {
    if (!contract) return;
    setText(
      JSON.stringify(
        { ...contract, nodeSkillPrefix: next || undefined },
        null,
        2,
      ),
    );
  }

  return (
    <Space direction="vertical" className="workflow-map-editor">
      <div className="node-skill-prefix">
        <label htmlFor="map-node-skill-prefix">{t("mapping.prefix")}</label>
        <Input
          id="map-node-skill-prefix"
          placeholder={workflowName}
          value={typeof prefix === "string" ? prefix : ""}
          readOnly={!editor.editable || !contract}
          disabled={editor.busy}
          autoComplete="off"
          spellCheck={false}
          aria-describedby="map-prefix-help"
          aria-invalid={!!problem}
          status={problem ? "error" : undefined}
          onChange={(event) => changePrefix(event.target.value)}
        />
        <div id="map-prefix-help">
          <div className="muted">{t("mapping.prefixHint")}</div>
          {longest && (
            <div aria-live="polite">
              {t("mapping.prefixPreview")} <code>{longest}</code> (
              {longest.length}/{NODE_SKILL_NAME_LIMIT})
            </div>
          )}
          {problem && <Alert type="error" showIcon title={problem} />}
        </div>
      </div>
      <label htmlFor="map-contract-edit">{t("mapping.contract")}</label>
      <Input.TextArea
        id="map-contract-edit"
        rows={15}
        readOnly={!editor.editable}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {(!contract || editor.failure) && (
        <Alert
          showIcon
          type="error"
          title={!contract ? t("mapping.invalid") : editor.failure}
        />
      )}
      {seed && (
        <p>
          {t("mapping.fromPlan")} <code>{seed.hash}</code>
        </p>
      )}
      {seed?.problem && <Alert showIcon type="warning" title={seed.problem} />}
      {editor.editable && (
        <Button
          loading={editor.busy}
          disabled={editor.changed || !contract || !!problem}
          onClick={() =>
            contract && void editor.save({ ...seed?.edit, contract })
          }
        >
          {t(seed?.edit ? "mapping.adopt" : "mapping.save")}
        </Button>
      )}
    </Space>
  );
}
