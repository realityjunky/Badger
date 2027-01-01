import { Alert, Button, Modal, Space, Spin, Table, Tag } from "antd";
import { useEffect, useState } from "react";
import { trialClient, trialUrls } from "../../api/client.js";
import type { PublicationTrial } from "../../api/publications.js";
import { useI18n } from "../../i18n/I18nContext.js";

export interface TrialEvidenceRecord {
  type: string;
  id: string;
  label: string;
  hash: string;
}

export function TrialList({
  basePath,
  workflowId,
  publicationId,
  trials,
  canAccept,
  busy,
  onAccept,
}: {
  basePath: string;
  workflowId: string;
  publicationId: string;
  trials: PublicationTrial[];
  canAccept: boolean;
  busy: boolean;
  onAccept(trial: PublicationTrial): void;
}) {
  const { t, locale, format } = useI18n();
  const date = (value: string) => new Date(value).toLocaleString(locale);
  if (trials.length === 0)
    return <p className="muted">{t("publication.trialEmpty")}</p>;
  return (
    <Table
      rowKey="id"
      size="small"
      pagination={false}
      scroll={{ x: 1000 }}
      dataSource={trials}
      columns={[
        { title: t("publication.trialHost"), dataIndex: "host" },
        {
          title: t("publication.trialResult"),
          render: (_, trial) => (
            <Tag color={trial.passed ? "success" : "error"}>
              {t(
                trial.passed
                  ? "publication.trialPassed"
                  : "publication.trialFailed",
              )}
            </Tag>
          ),
        },
        {
          title: t("publication.trialSubmittedBy"),
          dataIndex: "submittedByName",
        },
        {
          title: t("publication.trialSubmittedAt"),
          dataIndex: "submittedAt",
          render: date,
        },
        {
          title: t("publication.status"),
          render: (_, trial) =>
            trial.acceptedAt ? (
              <Space direction="vertical" size={0}>
                <Tag color="success">{t("publication.trialAccepted")}</Tag>
                {trial.acceptedByName && (
                  <span>
                    {format("publication.trialAcceptedBy", {
                      name: trial.acceptedByName,
                      time: date(trial.acceptedAt),
                    })}
                  </span>
                )}
              </Space>
            ) : canAccept ? (
              <Button
                size="small"
                loading={busy}
                onClick={() => onAccept(trial)}
              >
                {t("publication.trialAccept")}
              </Button>
            ) : (
              <Tag>{t("publication.trialPending")}</Tag>
            ),
        },
        {
          title: t("publication.trialFiles"),
          render: (_, trial) => {
            const urls = trialUrls(
              basePath,
              { workflowId, publicationId },
              trial.id,
            );
            return (
              <Space wrap>
                <a href={urls.report} target="_blank" rel="noreferrer">
                  {t("publication.trialReport")}
                </a>
                <a href={urls.transcript} target="_blank" rel="noreferrer">
                  {t("publication.trialTranscript")}
                </a>
              </Space>
            );
          },
        },
      ]}
    />
  );
}

export function TrialAcceptConfirmation({
  trial,
  busy,
  onConfirm,
  onCancel,
}: {
  trial: PublicationTrial;
  busy: boolean;
  onConfirm(): void;
  onCancel(): void;
}) {
  const { t, locale } = useI18n();
  return (
    <div className="trial-accept-confirmation">
      <h3>{t("publication.trialAcceptTitle")}</h3>
      <p>{t("publication.trialAcceptHelp")}</p>
      <p>
        {t("publication.trialHost")}: <code>{trial.host}</code> ·{" "}
        {t(
          trial.passed ? "publication.trialPassed" : "publication.trialFailed",
        )}{" "}
        · {t("publication.trialSubmittedBy")}: {trial.submittedByName} ·{" "}
        {t("publication.trialSubmittedAt")}:{" "}
        {new Date(trial.submittedAt).toLocaleString(locale)}
      </p>
      <Space>
        <Button onClick={onCancel} disabled={busy}>
          {t("common.cancel")}
        </Button>
        <Button type="primary" loading={busy} onClick={onConfirm}>
          {t("publication.trialAcceptConfirm")}
        </Button>
      </Space>
    </div>
  );
}

export function TrialEvidence({
  records,
}: {
  records: readonly TrialEvidenceRecord[];
}) {
  const { t } = useI18n();
  const trials = records.filter((record) => record.type === "trial-run");
  if (trials.length === 0) return null;
  return (
    <section className="publication-trial-evidence">
      <h4>{t("publication.trialEvidence")}</h4>
      <p className="muted">{t("publication.trialEvidenceNote")}</p>
      <ul>
        {trials.map((record) => (
          <li key={record.id}>
            {record.label} · <code>{record.hash}</code>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PublicationTrials({
  basePath,
  workflowId,
  publicationId,
  canAccept,
  onChanged,
}: {
  basePath: string;
  workflowId: string;
  publicationId: string;
  canAccept: boolean;
  onChanged?: () => void;
}) {
  const { t } = useI18n();
  const [trials, setTrials] = useState<PublicationTrial[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [accepting, setAccepting] = useState<PublicationTrial | null>(null);
  const client = trialClient(basePath, { workflowId, publicationId });
  useEffect(() => {
    const controller = new AbortController();
    void client.list(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) {
          setTrials(value.trials);
          setFailure(null);
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setFailure(
            error instanceof Error
              ? error.message
              : t("publication.trialsFailed"),
          );
      },
    );
    return () => controller.abort();
  }, [basePath, workflowId, publicationId]);
  async function accept() {
    if (!accepting || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const { trial } = await client.accept(accepting.id, {
        confirmed: true,
        requestId: crypto.randomUUID(),
      });
      setTrials((current) =>
        (current ?? []).map((row) => (row.id === trial.id ? trial : row)),
      );
      setAccepting(null);
      onChanged?.();
    } catch (error) {
      setFailure(
        error instanceof Error
          ? error.message
          : t("publication.trialAcceptFailed"),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {failure && <Alert type="error" showIcon title={failure} />}
      {trials ? (
        <TrialList
          basePath={basePath}
          workflowId={workflowId}
          publicationId={publicationId}
          trials={trials}
          canAccept={canAccept}
          busy={busy}
          onAccept={setAccepting}
        />
      ) : failure ? null : (
        <Spin />
      )}
      <Modal
        open={accepting !== null}
        onCancel={() => {
          if (!busy) setAccepting(null);
        }}
        footer={null}
        destroyOnHidden
      >
        {accepting && (
          <TrialAcceptConfirmation
            trial={accepting}
            busy={busy}
            onConfirm={() => void accept()}
            onCancel={() => setAccepting(null)}
          />
        )}
      </Modal>
    </>
  );
}
