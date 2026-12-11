import { RightOutlined } from "@ant-design/icons";
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Tabs,
  Tag,
} from "antd";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  createToken,
  loadTokens,
  revokeToken,
  type PersonalAccessToken,
  type TokenScope,
  loadTokenWorkflowRoles,
  type TokenWorkflowRole,
} from "../../api/tokens.js";
import { readBasePath } from "../../app/paths.js";
import { StatusPill } from "../../components/StatusPill.js";
import { useI18n } from "../../i18n/I18nContext.js";
import { McpSetup } from "./McpSetup.js";

interface TokenForm {
  name: string;
  scopes: TokenScope[];
  days: number;
  selectedRoles: string[];
}

export function TokenSettings() {
  const { t, format } = useI18n();
  const basePath = readBasePath(document);
  const [parameters, setParameters] = useSearchParams();
  const tab = parameters.get("tab");
  const activeTab = tab === "connect" || tab === "create" ? tab : "tokens";
  const [tokens, setTokens] = useState<PersonalAccessToken[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [saving, setSaving] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [created, setCreated] = useState<{ secret: string } | null>(null);
  const [workflowRoles, setWorkflowRoles] = useState<
    TokenWorkflowRole[] | null
  >(null);
  const [rolesLoadFailed, setRolesLoadFailed] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">(
    "idle",
  );
  const [failure, setFailure] = useState<{
    action: "create" | "revoke";
    kind: "conflict" | "failed" | "denied";
  } | null>(null);
  const [form] = Form.useForm<TokenForm>();
  const reload = () => {
    setTokens(null);
    setWorkflowRoles(null);
    setRefresh((value) => value + 1);
  };
  const canCreate =
    tokens !== null && workflowRoles !== null && !saving && revoking === null;
  const sortedTokens = tokens
    ?.slice()
    .sort(
      (left, right) =>
        Number(left.revokedAt !== null) - Number(right.revokedAt !== null),
    );

  const selectTab = (key: string) => {
    const next = new URLSearchParams(parameters);
    if (key === "tokens") next.delete("tab");
    else next.set("tab", key);
    setParameters(next);
  };
  const scopeNames = {
    engineer: t("tokens.scope.engineer"),
    expert: t("tokens.scope.expert"),
    operator: t("tokens.scope.operator"),
  };

  useEffect(() => {
    setTokens(null);
    setWorkflowRoles(null);
  }, [basePath]);
  useEffect(() => {
    const controller = new AbortController();
    setLoadFailed(false);
    setFailure(null);
    void loadTokens(basePath, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result.kind === "ok") setTokens(result.value.tokens);
      else {
        setLoadFailed(true);
        if (result.kind === "denied") setTokens(null);
      }
    });
    return () => controller.abort();
  }, [basePath, refresh]);
  useEffect(() => {
    const controller = new AbortController();
    setRolesLoadFailed(false);
    void loadTokenWorkflowRoles(basePath, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (result.kind === "ok") setWorkflowRoles(result.value.workflows);
      else setRolesLoadFailed(true);
    });
    return () => controller.abort();
  }, [basePath, refresh]);

  const submit = async (values: TokenForm) => {
    if (!canCreate) return;
    setSaving(true);
    setFailure(null);
    const result = await createToken(basePath, {
      name: values.name.trim(),
      scopes: values.scopes,
      workflowRoles: workflowRoles.flatMap((grant) => {
        const roles = grant.roles.filter((role) =>
          values.selectedRoles.includes(
            JSON.stringify([grant.workflowId, role]),
          ),
        );
        return roles.length ? [{ workflowId: grant.workflowId, roles }] : [];
      }),
      ...(values.days === 90
        ? {}
        : {
            expiresAt: new Date(
              Date.now() + values.days * 24 * 60 * 60 * 1000,
            ).toISOString(),
          }),
    });
    setSaving(false);
    if (result.kind !== "ok") {
      setFailure({ action: "create", kind: result.kind });
      return;
    }
    setTokens((current) => [result.value.token, ...(current ?? [])]);
    form.resetFields();
    setCopyState("idle");
    setCreated({ secret: result.value.secret });
  };

  const revoke = async (token: PersonalAccessToken) => {
    if (saving || revoking !== null) return;
    setRevoking(token.id);
    setFailure(null);
    const result = await revokeToken(basePath, token);
    setRevoking(null);
    if (result.kind !== "ok") {
      setFailure({ action: "revoke", kind: result.kind });
      return;
    }
    setTokens(
      (current) =>
        current?.map((entry) =>
          entry.id === token.id ? result.value.token : entry,
        ) ?? null,
    );
  };

  const retry = (
    <Button disabled={saving || revoking !== null} onClick={reload}>
      {t("common.retry")}
    </Button>
  );
  const notice =
    failure === null ? null : (
      <Alert
        showIcon
        type="error"
        title={t(
          failure.kind === "conflict"
            ? "tokens.conflict"
            : "tokens.writeFailed",
        )}
        action={retry}
      />
    );

  const loadError = loadFailed && (
    <Alert
      showIcon
      type="error"
      title={t("tokens.loadFailed")}
      action={retry}
    />
  );
  const rolesLoadError = rolesLoadFailed && (
    <Alert
      showIcon
      type="error"
      title={t("tokens.workflowRolesLoadFailed")}
      action={retry}
    />
  );

  return (
    <section className="settings-panel">
      <Tabs
        activeKey={activeTab}
        onChange={selectTab}
        size="small"
        items={[
          {
            key: "tokens",
            label: t("tokens.list"),
            children: (
              <div className="token-panel">
                {tokens === null && !loadFailed && (
                  <p role="status">{t("common.loading")}</p>
                )}
                {loadError}
                {rolesLoadError}
                {failure?.action === "revoke" && notice}
                {sortedTokens?.length === 0 && (
                  <p className="empty-state">{t("tokens.empty")}</p>
                )}
                {sortedTokens && sortedTokens.length > 0 && (
                  <ul className="personal-tokens" role="list">
                    {sortedTokens.map((token) => (
                      <li key={token.id}>
                        <TokenCard
                          token={token}
                          workflowRoles={workflowRoles ?? []}
                          revokeDisabled={saving || revoking !== null}
                          revoking={revoking === token.id}
                          onRevoke={() => revoke(token)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ),
          },
          {
            key: "create",
            label: t("tokens.create"),
            children: (
              <div className="token-panel">
                {((tokens === null && !loadFailed) ||
                  (workflowRoles === null && !rolesLoadFailed)) && (
                  <p role="status">{t("common.loading")}</p>
                )}
                {loadError}
                {rolesLoadError}
                {failure?.action === "create" && notice}
                <Form
                  form={form}
                  name="personal-token"
                  layout="vertical"
                  disabled={!canCreate}
                  onFinish={(values) => void submit(values)}
                  initialValues={{ scopes: [], days: 90, selectedRoles: [] }}
                >
                  <Form.Item
                    name="name"
                    label={t("tokens.name")}
                    rules={[
                      {
                        required: true,
                        whitespace: true,
                        message: t("tokens.required"),
                      },
                    ]}
                  >
                    <Input maxLength={120} autoComplete="off" />
                  </Form.Item>
                  <Form.Item
                    name="selectedRoles"
                    label={t("tokens.workflowRoles")}
                    rules={[
                      {
                        required: true,
                        type: "array",
                        min: 1,
                        message: t("tokens.chooseWorkflowRole"),
                      },
                    ]}
                  >
                    <Select
                      mode="multiple"
                      optionFilterProp="label"
                      options={(workflowRoles ?? []).map((grant) => ({
                        label: grant.groupName + " · " + grant.workflowName,
                        options: grant.roles.map((role) => ({
                          value: JSON.stringify([grant.workflowId, role]),
                          label: grant.workflowName + " · " + role,
                        })),
                      }))}
                    />
                  </Form.Item>
                  <Form.Item
                    name="scopes"
                    label={t("tokens.scopes")}
                    extra={t("tokens.permissions")}
                    rules={[
                      {
                        required: true,
                        type: "array",
                        min: 1,
                        message: t("tokens.chooseScope"),
                      },
                    ]}
                  >
                    <Checkbox.Group
                      options={Object.entries(scopeNames).map(
                        ([value, label]) => ({
                          value,
                          label,
                        }),
                      )}
                    />
                  </Form.Item>
                  <Form.Item name="days" label={t("tokens.expiration")}>
                    <Select
                      options={[7, 30, 90].map((days) => ({
                        value: days,
                        label: format("tokens.days", { days }),
                      }))}
                    />
                  </Form.Item>
                  <Form.Item>
                    <Button type="primary" htmlType="submit" loading={saving}>
                      {t("tokens.create")}
                    </Button>
                  </Form.Item>
                </Form>
              </div>
            ),
          },
          {
            key: "connect",
            label: t("mcp.title"),
            children: <McpSetup />,
          },
        ]}
      />
      {created !== null && (
        <Modal
          open
          title={t("tokens.createdTitle")}
          closable={false}
          maskClosable={false}
          keyboard={false}
          footer={
            <Button
              type="primary"
              onClick={() => {
                setCreated(null);
                selectTab("tokens");
              }}
            >
              {t("tokens.saved")}
            </Button>
          }
        >
          <Alert showIcon type="warning" title={t("tokens.showOnce")} />
          <div className="personal-token-secret">
            <label htmlFor="token-secret">{t("tokens.secret")}</label>
            <Input.TextArea
              id="token-secret"
              readOnly
              value={created.secret}
              autoComplete="off"
              spellCheck={false}
              rows={3}
            />
            <Button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(created.secret);
                  setCopyState("copied");
                } catch {
                  setCopyState("failed");
                }
              }}
            >
              {t("tokens.copy")}
            </Button>
            {copyState !== "idle" && (
              <p role="status">
                {t(
                  copyState === "copied"
                    ? "tokens.copied"
                    : "tokens.copyFailed",
                )}
              </p>
            )}
          </div>
        </Modal>
      )}
    </section>
  );
}

function TokenCard({
  token,
  workflowRoles,
  revokeDisabled,
  revoking,
  onRevoke,
}: {
  token: PersonalAccessToken;
  workflowRoles: TokenWorkflowRole[];
  revokeDisabled: boolean;
  revoking: boolean;
  onRevoke: () => Promise<void>;
}) {
  const { t, locale } = useI18n();
  const revoked = token.revokedAt !== null;
  const status = revoked
    ? "revoked"
    : Date.parse(token.expiresAt) <= Date.now()
      ? "expired"
      : "active";

  return (
    <article
      className="personal-token"
      data-status={status}
      aria-label={token.name}
    >
      <details open={!revoked}>
        <summary className="personal-token-heading">
          <RightOutlined aria-hidden="true" />
          <span className="personal-token-name">{token.name}</span>
          <StatusPill tone={status === "active" ? "success" : "neutral"}>
            {t(`tokens.${status}`)}
          </StatusPill>
        </summary>
        <div className="personal-token-body">
          <code>{token.prefix}</code>
          <Space wrap>
            {token.scopes.map((scope) => (
              <Tag key={scope}>{t(`tokens.scope.${scope}`)}</Tag>
            ))}
          </Space>
          <dl className="personal-token-details">
            <div>
              <dt>{t("tokens.workflowRoles")}</dt>
              <dd>
                {token.workflowRoles
                  ?.map(
                    (grant) =>
                      (workflowRoles.find(
                        (option) => option.workflowId === grant.workflowId,
                      )?.workflowName ?? grant.workflowId) +
                      " · " +
                      grant.roles.join(", "),
                  )
                  .join(" / ") ?? t("tokens.legacy")}
              </dd>
            </div>
            <div>
              <dt>{t("tokens.created")}</dt>
              <dd>{new Date(token.createdAt).toLocaleString(locale)}</dd>
            </div>
            <div>
              <dt>{t("tokens.expires")}</dt>
              <dd>{new Date(token.expiresAt).toLocaleString(locale)}</dd>
            </div>
            <div>
              <dt>{t("tokens.lastUsed")}</dt>
              <dd>
                {token.lastUsedAt === null
                  ? t("tokens.neverUsed")
                  : new Date(token.lastUsedAt).toLocaleString(locale)}
              </dd>
            </div>
            {token.lastUsedChannel !== null && (
              <div>
                <dt>{t("tokens.channel")}</dt>
                <dd>{t("tokens.channel.mcp")}</dd>
              </div>
            )}
          </dl>
          {!revoked && (
            <div>
              <Popconfirm
                title={t("tokens.revokeConfirm")}
                description={t("tokens.revokeHint")}
                okText={t("tokens.revokeAction")}
                cancelText={t("workflow.cancel")}
                onConfirm={onRevoke}
                disabled={revokeDisabled}
              >
                <Button danger disabled={revokeDisabled} loading={revoking}>
                  {t("tokens.revoke")}
                </Button>
              </Popconfirm>
            </div>
          )}
        </div>
      </details>
    </article>
  );
}
