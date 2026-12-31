import { Alert, Button, Input, Modal, Radio, Space } from "antd";
import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  listHosts,
  localInstallPrompt,
  localUninstallCommand,
  resolveHost,
  type AgentHost,
  type InstallScope,
  type CommandShell,
} from "@realityjunky/badger-hosts/configuration";
import type { PublishedPackage } from "../../api/publications.js";
import { documentationSearch } from "../../documentation/sections.js";
import { useI18n } from "../../i18n/I18nContext.js";
import { hostSetupText } from "../../util/hostSetup.js";

export function WorkflowHostInstall({
  workflowId,
  publication,
  deploymentUrl,
  onClose,
}: {
  workflowId: string;
  publication: PublishedPackage | null;
  deploymentUrl: string;
  onClose(): void;
}) {
  const { t } = useI18n();
  const location = useLocation();
  const [host, setHost] = useState<AgentHost>(() => listHosts()[0]!.id);
  const [scope, setScope] = useState<InstallScope>("project");
  const [shell, setShell] = useState<CommandShell>("posix");
  const [action, setAction] = useState<"install" | "uninstall">("install");
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const installing = action === "install";
  const { text, failure } = publication
    ? hostSetupText(() =>
        installing
          ? localInstallPrompt({
              deploymentUrl,
              workflowId,
              publicationId: publication.id,
              packageHash: publication.packageHash,
              host,
              scope,
              shell,
            })
          : localUninstallCommand({ workflowId, host, scope, shell }),
      )
    : { text: "", failure: null };
  const descriptor = resolveHost(host);
  const roots = { projectRoot: "", homeRoot: "" };
  let skillsPath = "<skills directory>";
  let configurationPath: string | undefined;
  try {
    skillsPath = descriptor.skillsDirectory(scope, roots);
  } catch {
    // The host requires an explicit skills directory; the prompt has a placeholder.
  }
  try {
    configurationPath = descriptor.mcp?.configurationPath(scope, roots);
  } catch {
    configurationPath = undefined;
  }
  const displayPath = (value: string) =>
    value.startsWith("<") ? value : `${scope === "user" ? "~/" : "./"}${value}`;
  return (
    <Modal
      open={publication !== null}
      title={t("hosts.title")}
      onCancel={onClose}
      footer={<Button onClick={onClose}>{t("common.close")}</Button>}
      width={760}
      style={{ top: 24 }}
      styles={{
        body: { maxHeight: "calc(100dvh - 180px)", overflowY: "auto" },
      }}
      destroyOnHidden
    >
      <p>
        {t("hosts.localOnly")}{" "}
        <Link
          to={{
            ...location,
            search: documentationSearch(location.search, "install"),
          }}
        >
          {t("documentation.install.title")}
        </Link>
      </p>
      <p>
        {t("evaluation.hash")}:{" "}
        <code className="publication-hash">{publication?.packageHash}</code>
      </p>
      <Space orientation="vertical" size="middle" style={{ width: "100%" }}>
        <div className="field">
          <span className="field-label" id="host-action-label">
            {t("hosts.action")}
          </span>
          <Radio.Group
            aria-labelledby="host-action-label"
            value={action}
            onChange={(e) => {
              setAction(e.target.value as "install" | "uninstall");
              setCopy("idle");
            }}
            options={[
              { value: "install", label: t("hosts.install") },
              { value: "uninstall", label: t("hosts.uninstall") },
            ]}
          />
        </div>
        <div className="field">
          <span className="field-label" id="install-host-label">
            {t("mcp.host")}
          </span>
          <Radio.Group
            aria-labelledby="install-host-label"
            value={host}
            onChange={(e) => {
              setHost(e.target.value as AgentHost);
              setCopy("idle");
            }}
            options={listHosts().map((descriptor) => ({
              value: descriptor.id,
              label: descriptor.displayName,
            }))}
          />
        </div>
        <div className="field">
          <span className="field-label" id="install-scope-label">
            {t("hosts.scope")}
          </span>
          <Radio.Group
            aria-labelledby="install-scope-label"
            value={scope}
            onChange={(e) => {
              setScope(e.target.value as InstallScope);
              setCopy("idle");
            }}
            options={[
              { value: "project", label: t("hosts.project") },
              { value: "user", label: t("hosts.user") },
            ]}
          />
        </div>
        <p className="muted">
          {t("hosts.destination")}:{" "}
          <code>
            {displayPath(skillsPath)}/badger-{workflowId}
          </code>
          {configurationPath !== undefined && (
            <>
              <br />
              {t("mcp.configuration")}:{" "}
              <code>{displayPath(configurationPath)}</code>
            </>
          )}
        </p>
        <div className="field">
          <span className="field-label" id="install-shell-label">
            {t("hosts.shell")}
          </span>
          <Radio.Group
            aria-labelledby="install-shell-label"
            value={shell}
            onChange={(event) => {
              setShell(event.target.value as CommandShell);
              setCopy("idle");
            }}
            options={[
              { value: "posix", label: "POSIX (macOS / Linux)" },
              { value: "powershell", label: "PowerShell (Windows)" },
            ]}
          />
        </div>
        <p>{t(installing ? "hosts.installInstructions" : "hosts.confirm")}</p>
        {failure === null ? (
          <Input.TextArea
            readOnly
            rows={6}
            className="mcp-configuration"
            aria-label={t(installing ? "hosts.installPrompt" : "hosts.command")}
            value={text}
          />
        ) : (
          <Alert type="error" showIcon title={failure} />
        )}
        <Button
          type="primary"
          disabled={!text}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text);
              setCopy("copied");
            } catch {
              setCopy("failed");
            }
          }}
        >
          {t(installing ? "hosts.copyInstall" : "hosts.copy")}
        </Button>
        <p role="status">
          {copy === "copied" &&
            t(installing ? "hosts.installCopied" : "hosts.copied")}
          {copy === "failed" &&
            t(installing ? "hosts.installCopyFailed" : "hosts.copyFailed")}
        </p>
      </Space>
    </Modal>
  );
}
