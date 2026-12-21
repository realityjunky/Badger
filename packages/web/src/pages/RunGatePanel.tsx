import { operationPath, runRoutes } from "@realityjunky/badger/operations";
import { canonicalHumanDecision } from "@realityjunky/badger/runtime-contract";
import type { RunDecisionPreview } from "@realityjunky/badger/workflow-runtime";
import {
  Alert,
  Button,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
} from "antd";
import { useEffect, useState, type ReactNode } from "react";
import type { DecisionScalar } from "@realityjunky/badger";
import type { WorkflowGateAnswer } from "@realityjunky/badger/workflow-runtime";
import type { RunGate } from "../api/runs.js";
import { questionnaireRequest } from "../api/questionnaire.js";
import { StatusPill } from "../components/StatusPill.js";
import { useI18n } from "../i18n/I18nContext.js";
import { useInbox } from "../inbox/InboxContext.js";

export function useRunGate(basePath: string, runId: string) {
  const { t } = useI18n();
  const [gates, setGates] = useState<RunGate[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const result = await questionnaireRequest<{ gates: RunGate[] }>(
          basePath,
          operationPath(runRoutes.gates, { runId }),
          "GET",
          undefined,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setGates(result.gates);
          setFailure(null);
        }
      } catch (error) {
        if (!controller.signal.aborted)
          setFailure(error instanceof Error ? error.message : t("run.failed"));
      } finally {
        loading = false;
      }
    };
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [basePath, runId, refresh]);
  return {
    gate: gates?.find((gate) => gate.state === "open") ?? gates?.[0],
    failure,
    loading: gates === null && failure === null,
    reload: () => setRefresh((value) => value + 1),
  };
}

export function RunGatePanel({
  basePath,
  runId,
  gate,
  onChanged,
  onEvidence,
  children,
}: {
  basePath: string;
  runId: string;
  gate: RunGate;
  onChanged(): void;
  onEvidence(): void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const inbox = useInbox();
  const [choiceId, setChoiceId] = useState<string>();
  const [inputs, setInputs] = useState<Record<string, DecisionScalar>>({});
  const [rationale, setRationale] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [review, setReview] = useState<{
    answer: WorkflowGateAnswer;
    decision: RunDecisionPreview["decision"];
    confirmationHash: string;
    requestId: string;
  } | null>(null);
  const action = gate.pendingAction;
  const choice = action.choices?.find((choice) => choice.id === choiceId);
  const fields =
    choice?.requiredInputs?.fields ?? action.requiredInputs?.fields ?? [];
  const route = { runId, gateId: gate.id };
  const requestReview = async () => {
    if (!choiceId || busy) return;
    setBusy(true);
    setFailure(null);
    const answer = {
      choiceId,
      inputs,
      ...(rationale.trim() ? { rationale } : {}),
    };
    try {
      const { preview } = await questionnaireRequest<{
        preview: RunDecisionPreview;
      }>(basePath, operationPath(runRoutes.preview, route), "POST", answer);
      setReview({
        decision: preview.decision,
        answer,
        confirmationHash: preview.confirmationHash,
        requestId: crypto.randomUUID(),
      });
    } catch (error) {
      setFailure(error instanceof Error ? error.message : t("run.gateFailed"));
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    if (!review || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await questionnaireRequest(
        basePath,
        operationPath(runRoutes.answer, route),
        "POST",
        {
          ...review.answer,
          confirmed: true,
          confirmationHash: review.confirmationHash,
          requestId: review.requestId,
        },
      );
      setReview(null);
      onChanged();
      await inbox.refresh();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : t("run.gateFailed"));
    } finally {
      setBusy(false);
    }
  };
  if (gate.state === "answered")
    return <Alert type="success" showIcon message={t("run.gateAnswered")} />;
  if (gate.state !== "open") return null;
  return (
    <section className="run-card run-gate" aria-label={t("run.humanGate")}>
      <div className="run-card-header">
        <div>
          <div className="run-gate-status">
            <StatusPill tone="warning">{t("run.humanGate")}</StatusPill>
          </div>
          <h2>{action.question ?? action.prompt ?? t("run.pending")}</h2>
        </div>
        {(action.scope || gate.finalizationPreview) && (
          <Button onClick={onEvidence}>{t("run.gateScope")}</Button>
        )}
      </div>
      <p className="run-gate-help">{t("run.humanGateHelp")}</p>
      {!gate.canAnswer ? (
        <Alert type="info" showIcon message={t("run.gateAuthority")} />
      ) : (
        <Form layout="vertical" onFinish={() => void requestReview()}>
          <Form.Item
            label={t("run.gateDecision")}
            htmlFor={`gate-${gate.id}-choice`}
            required
          >
            <Select
              id={`gate-${gate.id}-choice`}
              value={choiceId}
              disabled={busy}
              options={action.choices?.map((choice) => ({
                value: choice.id,
                label: (
                  <span className="run-gate-choice-label">{choice.label}</span>
                ),
              }))}
              popupMatchSelectWidth={false}
              classNames={{
                content: "run-gate-choice-content",
                popup: { root: "run-gate-choice-popup" },
              }}
              onChange={(value) => {
                setChoiceId(value);
                setInputs({});
              }}
            />
          </Form.Item>
          {fields.map((field) => {
            const id = `gate-${gate.id}-${field.id}`;
            const values =
              field.values ??
              field.enum ??
              (field.type === "boolean" ? [true, false] : undefined);
            const change = (value: DecisionScalar | undefined) =>
              setInputs((current) => {
                const next = { ...current };
                if (value === undefined) delete next[field.id];
                else next[field.id] = value;
                return next;
              });
            return (
              <Form.Item
                key={field.id}
                label={field.id}
                htmlFor={id}
                required={field.required}
              >
                {values ? (
                  <Select
                    id={id}
                    disabled={busy}
                    allowClear
                    value={
                      inputs[field.id] === undefined
                        ? undefined
                        : String(inputs[field.id])
                    }
                    options={values.map((value) => ({
                      value: String(value),
                      label: String(value),
                    }))}
                    onChange={(value) =>
                      change(values.find((entry) => String(entry) === value))
                    }
                  />
                ) : field.type === "number" ? (
                  <InputNumber
                    id={id}
                    disabled={busy}
                    value={inputs[field.id] as number | undefined}
                    onChange={(value) => change(value ?? undefined)}
                  />
                ) : (
                  <Input
                    id={id}
                    disabled={busy}
                    maxLength={10000}
                    value={(inputs[field.id] as string) ?? ""}
                    onChange={(event) => change(event.target.value)}
                  />
                )}
              </Form.Item>
            );
          })}
          <Form.Item
            label={t("run.gateRationale")}
            htmlFor={`gate-${gate.id}-rationale`}
            required={
              action.rationale?.required ||
              (action.repair !== undefined &&
                choiceId === "retry-with-new-approach")
            }
          >
            <Input.TextArea
              id={`gate-${gate.id}-rationale`}
              value={rationale}
              disabled={busy}
              maxLength={10000}
              onChange={(event) => setRationale(event.target.value)}
              autoSize={{ minRows: 3, maxRows: 8 }}
            />
          </Form.Item>
          {failure && !review && (
            <Alert type="error" showIcon message={failure} />
          )}
          <Button
            type="primary"
            htmlType="submit"
            loading={busy}
            disabled={!choiceId}
          >
            {t("run.gateReview")}
          </Button>
        </Form>
      )}
      {children}
      <Modal
        open={review !== null}
        title={t("run.gateReview")}
        onCancel={() => {
          if (!busy) setReview(null);
        }}
        footer={
          <Space>
            <Button disabled={busy} onClick={() => setReview(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              type="primary"
              loading={busy}
              onClick={() => void confirm()}
            >
              {t("run.gateConfirm")}
            </Button>
          </Space>
        }
      >
        <p>{t("run.gateAttestation")}</p>
        <p>{choice?.label}</p>
        <pre className="run-json">
          {JSON.stringify(
            review?.decision
              ? JSON.parse(canonicalHumanDecision(review.decision))
              : review?.answer,
            null,
            2,
          )}
        </pre>
        <p>
          {t("run.gateRevision")}: {gate.revision}
        </p>
        <code className="run-value">{review?.confirmationHash}</code>
        {failure && <Alert type="error" showIcon message={failure} />}
      </Modal>
    </section>
  );
}
