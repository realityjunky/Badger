import { WorkflowAuthoring } from "./WorkflowAuthoring.js";
import { WorkflowFindings } from "./WorkflowFindings.js";
import { EllipsisOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Input,
  Modal,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  type TabsProps,
} from "antd";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import type { PackageView } from "../../api/packages.js";
import { questionnaireRequest } from "../../api/questionnaire.js";
import type {
  GatePreview,
  WorkflowVersionDetail,
} from "../../api/workflows.js";
import { ReloadRecordsButton } from "../../components/ReloadRecordsButton.js";
import { useI18n } from "../../i18n/I18nContext.js";
import { WorkflowPanel } from "./WorkflowPanel.js";

export function WorkflowPackage({
  basePath,
  detail,
  onChanged,
  mapped = false,
}: {
  mapped?: boolean;
  basePath: string;
  detail: WorkflowVersionDetail;
  onChanged(): void;
}) {
  const { t } = useI18n();
  const location = useLocation();
  const section = useRef<HTMLElement>(null);
  const pendingBefore = useRef(false);
  const [view, setView] = useState<PackageView | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [review, setReview] = useState<{
    preview: GatePreview;
    requestId: string;
    stateHash: string;
  } | null>(null);
  const [file, setFile] = useState<{ path: string; text: string } | null>(null);
  const [fileFilter, setFileFilter] = useState("");
  const [activeTab, setActiveTab] = useState<string>();
  useEffect(() => {
    if (new URLSearchParams(location.search).get("packageTab") === "findings")
      setActiveTab("findings");
  }, [location.search, location.key]);
  const path = `/workflows/${encodeURIComponent(detail.workflow.id)}/versions/${encodeURIComponent(detail.version.id)}`;
  useEffect(() => {
    const controller = new AbortController();
    void questionnaireRequest<PackageView>(
      basePath,
      `${path}/package`,
      "GET",
      undefined,
      controller.signal,
    ).then(
      (value) => {
        if (controller.signal.aborted) return;
        setView(value);
        const pending = value.jobs.some(
          (j) => j.status === "queued" || j.status === "running",
        );
        if (pendingBefore.current && !pending) onChanged();
        pendingBefore.current = pending;
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setFailure(
            error instanceof Error ? error.message : t("package.failed"),
          );
      },
    );
    return () => controller.abort();
  }, [basePath, path, detail.version.revision, refresh]);
  useEffect(() => {
    if (
      !view?.jobs.some((j) => j.status === "queued" || j.status === "running")
    )
      return;
    const timer = setTimeout(() => setRefresh((r) => r + 1), 1000);
    return () => clearTimeout(timer);
  }, [view]);
  useEffect(() => {
    if (location.hash === "#package" && view)
      section.current?.scrollIntoView({ block: "start" });
  }, [location.key, Boolean(view)]);
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    try {
      await action();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : t("package.failed"));
    } finally {
      setBusy(false);
    }
  }
  async function preview() {
    const { preview } = await questionnaireRequest<{ preview: GatePreview }>(
      basePath,
      `${path}/gates/generation/preview`,
      "POST",
      {},
    );
    if (preview.boundHashes.creatorState !== view?.currentStateHash) {
      setRefresh((r) => r + 1);
      throw new Error(t("package.changed"));
    }
    setReview({
      preview,
      stateHash: view.currentStateHash!,
      requestId: crypto.randomUUID(),
    });
  }
  async function confirm() {
    if (!review) return;
    const { confirmation } = await questionnaireRequest<{
      confirmation: { confirmationHash: string };
    }>(basePath, `${path}/gates/generation/commit`, "POST", {
      confirmationHash: review.preview.confirmationHash,
      requestId: review.requestId,
    });
    await questionnaireRequest(basePath, `${path}/package/generate`, "POST", {
      confirmed: true,
      confirmationHash: confirmation.confirmationHash,
      stateHash: review.stateHash,
      requestId: review.requestId,
    });
    setReview(null);
    setActiveTab(undefined);
    setRefresh((r) => r + 1);
    onChanged();
  }
  const saved = view?.package;
  const latestBuild = mapped ? view?.jobs[0] : undefined;
  const pending = view?.jobs.some(
    (j) => j.status === "queued" || j.status === "running",
  );
  const packageActions = (
    <Space size="small">
      {!mapped && view?.canGenerate && detail.capabilities.generate && (
        <Button
          type="primary"
          disabled={busy || pending}
          onClick={() => void run(preview)}
        >
          {t(saved ? "package.regenerate" : "package.generate")}
        </Button>
      )}
      <ReloadRecordsButton
        disabled={busy}
        onClick={() => {
          setFailure(null);
          setRefresh((r) => r + 1);
        }}
      />
    </Space>
  );
  const tabs: NonNullable<TabsProps["items"]> = [];
  if (saved) {
    tabs.push(
      {
        key: "lanes",
        label: t("authoring.title"),
        children: (
          <WorkflowAuthoring
            key={saved.id}
            basePath={basePath}
            path={path}
            packageId={saved.id}
            canManage={detail.capabilities.generate}
            onChanged={onChanged}
          />
        ),
      },
      ...(detail.capabilities.generate
        ? [
            {
              key: "findings",
              label: t("finding.title"),
              children: (
                <WorkflowFindings
                  key={
                    saved.id +
                    "-" +
                    refresh +
                    "-" +
                    (new URLSearchParams(location.search).get("findingJob") ??
                      "")
                  }
                  basePath={basePath}
                  path={path}
                  mapped={
                    !!saved.authoringPlan.semanticDossier?.workingDossier
                      ?.content.contract
                  }
                  onChanged={onChanged}
                />
              ),
            },
          ]
        : []),
      {
        key: "plan",
        label: t("package.authoringPlan"),
        children: (
          <>
            <dl className="gate-hashes">
              <div>
                <dt>{t("package.authoringHash")}</dt>
                <dd>
                  <code>{saved.authoringPlan.authoringPlanHash}</code>
                </dd>
              </div>
            </dl>
            <Table
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={saved.authoringPlan.lanes}
              columns={[
                { title: t("package.lane"), dataIndex: "id" },
                {
                  title: t("package.wave"),
                  render: (_, lane) =>
                    Object.entries(saved.authoringPlan.dag).find(([, lanes]) =>
                      (lanes as string[]).includes(lane.id),
                    )?.[0],
                },
                {
                  title: t("package.dependencies"),
                  dataIndex: "dependencies",
                  render: (ids: string[]) => ids.join(", ") || "—",
                },
              ]}
            />
          </>
        ),
      },
    );
  }
  if (view?.jobs.length) {
    tabs.push({
      key: "jobs",
      label: t("package.jobs"),
      children: (
        <ul className="gate-pins" aria-live="polite">
          {view.jobs.map((job) => (
            <li key={job.id}>
              <Space wrap>
                <Tag>{t(`package.status.${job.status}`)}</Tag>
                {job.id === saved?.generationJobId && (
                  <Tag>{t("package.shownPackage")}</Tag>
                )}
                <code>{job.id}</code>
              </Space>
              {job.error && <p>{job.error}</p>}
            </li>
          ))}
        </ul>
      ),
    });
  }
  if (saved) {
    tabs.push({
      key: "files",
      label: t("package.files"),
      children: (
        <>
          <dl className="gate-hashes">
            <div>
              <dt>{t("package.hash")}</dt>
              <dd>
                <code>{saved.scaffoldHash}</code>
              </dd>
            </div>
            <div>
              <dt>{t("proposal.hash")}</dt>
              <dd>
                <code>{saved.proposalHash}</code>
              </dd>
            </div>
            {saved.assembledHash && (
              <div>
                <dt>{t("package.assembledHash")}</dt>
                <dd>
                  <code>{saved.assembledHash}</code>
                </dd>
              </div>
            )}
          </dl>
          {saved.assembledHash && (
            <Link
              to={`/evaluations?workflow=${encodeURIComponent(detail.workflow.id)}&version=${encodeURIComponent(detail.version.id)}`}
            >
              {t("page.evaluations.title")}
            </Link>
          )}
          <label className="field">
            {t("package.filterFiles")}
            <Input
              value={fileFilter}
              allowClear
              onChange={(event) => setFileFilter(event.target.value)}
            />
          </label>
          <Table
            size="small"
            rowKey="path"
            dataSource={saved.files.filter((entry) =>
              entry.path.toLowerCase().includes(fileFilter.toLowerCase()),
            )}
            pagination={{ pageSize: 10, showSizeChanger: false }}
            scroll={{ x: 720 }}
            columns={[
              {
                title: t("package.file"),
                dataIndex: "path",
                render: (value: string) => (
                  <Button
                    type="link"
                    onClick={() =>
                      void run(async () =>
                        setFile(
                          await questionnaireRequest(
                            basePath,
                            `${path}/package/file?path=${encodeURIComponent(value)}`,
                          ),
                        ),
                      )
                    }
                  >
                    {value}
                  </Button>
                ),
              },
              {
                title: t("package.owner"),
                dataIndex: "owner",
                render: (value: "auto" | "authored" | "source") => (
                  <Tag>{t(`package.owner.${value}`)}</Tag>
                ),
              },
              {
                title: "SHA-256",
                dataIndex: "sha256",
                render: (value: string) => (
                  <code className="package-file-hash">{value}</code>
                ),
              },
            ]}
          />
        </>
      ),
    });
  }
  return (
    <WorkflowPanel
      title={t("package.title")}
      hideHeading
      showGuidance={false}
      ref={section}
      id="package"
      data-testid="workflow-package"
      aria-labelledby="package-title"
      actions={tabs.length === 0 ? packageActions : undefined}
    >
      {failure && <Alert type="error" showIcon title={failure} />}
      {!view ? (
        <Spin />
      ) : (
        <>
          {latestBuild && latestBuild.status !== "succeeded" && (
            <Alert
              type={
                latestBuild.status === "failed"
                  ? "error"
                  : latestBuild.status === "cancelled"
                    ? "warning"
                    : "info"
              }
              showIcon
              role={latestBuild.status === "failed" ? "alert" : "status"}
              title={t(`package.status.${latestBuild.status}`)}
              description={
                <>
                  {latestBuild.error && <div>{latestBuild.error}</div>}
                  <code>{latestBuild.id}</code>
                </>
              }
              style={{ overflowWrap: "anywhere" }}
            />
          )}
          {!mapped && !view.canGenerate && (
            <Alert
              type="info"
              showIcon
              title={t("package.needInitialization")}
            />
          )}
          {saved?.status === "invalidated" && (
            <Alert
              type="warning"
              showIcon
              title={t("package.invalidated")}
              description={saved.invalidationReason}
            />
          )}
          {tabs.length > 0 && (
            <Tabs
              activeKey={
                tabs.find((tab) => tab.key === activeTab)?.key ?? tabs[0].key
              }
              onChange={setActiveTab}
              animated={false}
              tabBarExtraContent={packageActions}
              locale={{ dropdownAriaLabel: t("package.moreTabs") }}
              more={{
                trigger: "click",
                icon: (
                  <>
                    <EllipsisOutlined aria-hidden="true" />
                    <span className="sr-only">{t("package.moreTabs")}</span>
                  </>
                ),
              }}
              items={tabs}
            />
          )}
        </>
      )}
      <Modal
        open={!!review}
        title={t("package.review")}
        onCancel={() => !busy && setReview(null)}
        onOk={() => void run(confirm)}
        okText={t("package.confirm")}
        cancelText={t("workflow.cancel")}
        confirmLoading={busy}
      >
        <p>{t("package.confirmHelp")}</p>
        <dl className="gate-hashes">
          {review &&
            Object.entries(review.preview.boundHashes).map(([key, hash]) => (
              <div key={key}>
                <dt>
                  {t(
                    key === "proposal"
                      ? "proposal.hash"
                      : key === "plan"
                        ? "plan.hash"
                        : "proposal.currentState",
                  )}
                </dt>
                <dd>
                  <code>{hash}</code>
                </dd>
              </div>
            ))}
        </dl>
      </Modal>
      <Modal
        open={!!file}
        title={file?.path}
        onCancel={() => setFile(null)}
        footer={null}
        width={960}
      >
        <pre className="package-file-preview">{file?.text}</pre>
      </Modal>
    </WorkflowPanel>
  );
}
