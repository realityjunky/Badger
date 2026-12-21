import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer, type AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { startTestService } from "../../server/src/testing/index.js";
import { createBadgerMcp } from "../../mcp/src/index.js";
import {
  publishedFixture,
  operator,
  decisionPlan,
} from "../../server/test/fixtures/runs.js";

test("an Operator reviews and answers a Run gate in the dashboard, then the Agent continues", async ({
  page,
  context,
}, testInfo) => {
  test.setTimeout(120_000);
  const port = await new Promise<number>((resolve, reject) => {
    const reservation = createServer();
    reservation.once("error", reject);
    reservation.listen(0, "127.0.0.1", () => {
      const port = (reservation.address() as AddressInfo).port;
      reservation.close((error) => (error ? reject(error) : resolve(port)));
    });
  });
  const service = await startTestService({
    initialTime: new Date().toISOString(),
    environment: {
      BADGER_PORT: String(port),
      BADGER_WEB_DIR: path.resolve("dist"),
      BADGER_BOOTSTRAP_ADMINISTRATORS: "admin@example.com",
      BADGER_ALLOWED_ORIGINS: `http://localhost,http://127.0.0.1:${port}`,
    },
  });
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "badger-browser-gate-"));
  let mcp: ReturnType<typeof createBadgerMcp> | undefined;
  let client: Client | undefined;
  try {
    const f = await publishedFixture(service, decisionPlan);
    mcp = createBadgerMcp({
      url: service.baseUrl,
      token: f.operatorToken,
      agentHost: "Planning Agent",
      profile: "operator",
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await mcp.connect(b);
    client = new Client({ name: "browser-operator", version: "1" });
    await client.connect(a);
    const tool = async (name: string, args: Record<string, unknown>) => {
      const result = await client!.callTool({ name, arguments: args });
      expect(result.isError, JSON.stringify(result)).not.toBe(true);
      return JSON.parse((result.content as { text: string }[])[0].text);
    };
    const args = { projectRoot: root, runId: "browser-gate" };
    const started = await tool("start", {
      ...args,
      workflowId: f.workflow.id,
      publicationId: f.publication.id,
      packageHash: f.publication.packageHash,
      hostLabel: "Lab workstation",
      confirmed: true,
    });
    expect(started.requiresPerson).toBe(true);
    await expect
      .poll(
        async () =>
          (await f.call("/me/inbox", "GET", undefined, operator)).items.filter(
            (item: any) => item.href.startsWith("/runs/"),
          ).length,
      )
      .toBe(1);
    const inbox = await f.call("/me/inbox", "GET", undefined, operator);
    const item = inbox.items.find((item: any) =>
      item.href.startsWith("/runs/"),
    );
    await context.setExtraHTTPHeaders({
      "x-badger-test-person": JSON.stringify(operator),
    });
    await page.goto(`${service.baseUrl}${item.href}`);
    await page.getByTestId("language-switch").click();
    await page.getByRole("menuitem", { name: "English", exact: true }).click();
    await expect(
      page.getByText("May this report be released?", { exact: true }),
    ).toBeVisible();
    await page.getByLabel("Decision", { exact: true }).click();
    await page.getByLabel("Decision", { exact: true }).press("ArrowDown");
    await page.getByLabel("Decision", { exact: true }).press("Enter");
    await page.getByLabel("ticket", { exact: true }).fill("REL-66");
    await page
      .getByLabel("Rationale", { exact: true })
      .fill("Reviewed the report and its release scope.");
    const pendingTab = page.getByRole("tab", {
      name: "Pending action",
      exact: true,
    });
    const evidenceTab = page.getByRole("tab", {
      name: "Review bound evidence",
      exact: true,
    });
    await expect(pendingTab).toHaveAttribute("aria-selected", "true");
    await evidenceTab.click();
    await expect(evidenceTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tabpanel")).toContainText(
      "There is no bound evidence to review.",
    );
    await page.goBack();
    await expect(pendingTab).toHaveAttribute("aria-selected", "true");
    await expect(page.getByLabel("ticket", { exact: true })).toHaveValue(
      "REL-66",
    );
    await expect(page.getByLabel("Rationale", { exact: true })).toHaveValue(
      "Reviewed the report and its release scope.",
    );
    await page
      .getByRole("button", { name: "Review answer", exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("REL-66");
    await dialog
      .getByRole("button", { name: "Confirm answer", exact: true })
      .click();
    await expect(
      page.getByText(
        "Answer recorded. Your Agent will receive it on its next next or status call.",
        { exact: true },
      ),
    ).toBeVisible();
    const continued = await tool("next", args);
    expect(continued.continuation.disposition).toBe("done");
    await page
      .getByRole("button", { name: "Reload records", exact: true })
      .click();
    await expect(page.getByLabel("Run overview")).toContainText("Completed", {
      timeout: 15_000,
    });
    await page.screenshot({
      path: testInfo.outputPath("run-gate-completed.png"),
      fullPage: true,
    });
    await evidenceTab.click();
    const lineage = page.locator("details").filter({
      has: page.locator("summary", { hasText: "Evidence lineage" }),
    });
    await lineage.locator("summary").click();
    const chooser = lineage.getByRole("combobox");
    const decisionId = await chooser
      .locator("option")
      .filter({ hasText: "decision ·" })
      .getAttribute("value");
    await chooser.selectOption(decisionId!);
    await lineage.getByRole("button", { name: /^attestation ·/u }).click();
    await expect(
      lineage.getByRole("button", { name: /^decision ·/u }),
    ).toBeVisible();
    await expect(lineage).not.toContainText("REL-66");
    await page.getByTestId("language-switch").click();
    await page.getByRole("menuitem", { name: "中文", exact: true }).click();
    await expect(
      page.getByText("证据来源与依赖", { exact: false }),
    ).toBeVisible();
    await page.getByTestId("language-switch").click();
    await page.getByRole("menuitem", { name: "English", exact: true }).click();
    await pendingTab.click();
    const runId = started.runUrl.split("/").at(-1);
    await page.route(`**/api/v1/runs/${runId}`, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.run.continuation.finalizationPending = {
        transactionId: "interrupted-finalization",
        status: "applying",
        planHash: "a".repeat(64),
      };
      await route.fulfill({ response, json: body });
    });
    await page
      .getByRole("button", { name: "Reload records", exact: true })
      .click();
    await expect(
      page.getByText("Finalization transaction pending", { exact: true }),
    ).toBeVisible();
    await page.goto(
      `${service.baseUrl}/workflows/${f.workflow.id}/versions/${f.version.id}#review-publication`,
    );
    await page
      .getByRole("button", { name: "Install locally", exact: true })
      .click();
    const install = page.getByRole("dialog", {
      name: "Install on your computer",
    });
    const prompt = install.getByRole("textbox", {
      name: "Installation prompt",
    });
    expect(await prompt.inputValue()).toContain("'agent-install'");
    await install
      .getByRole("radio", { name: "Uninstall", exact: true })
      .check();
    const command = install.getByRole("textbox", {
      name: "Local preview command",
    });
    expect(await command.inputValue()).toContain("'preview-uninstall'");
    await install
      .getByRole("radio", { name: "PowerShell (Windows)", exact: true })
      .check();
    expect(await command.inputValue()).toContain(
      "& 'badger-hosts' 'preview-uninstall'",
    );
    await install.getByRole("radio", { name: "Install", exact: true }).check();
    await install.getByRole("radio", { name: "Codex", exact: true }).check();
    await install
      .getByRole("radio", { name: "Your user account", exact: true })
      .check();
    const selectedPrompt = await prompt.inputValue();
    expect(selectedPrompt).toContain(
      "'--host' 'codex' '--scope' 'user' '--platform' 'windows'",
    );
    expect(selectedPrompt).toContain("private browser form");
    await page
      .context()
      .grantPermissions(["clipboard-read", "clipboard-write"]);
    await install
      .getByRole("button", { name: "Copy installation prompt" })
      .click();
    await expect(install.getByRole("status")).toHaveText(
      "Installation prompt copied.",
    );
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      selectedPrompt,
    );
    await install
      .getByRole("link", { name: "Install a published workflow" })
      .click();
    const installGuide = page.getByRole("dialog", {
      name: "Documentation",
      exact: true,
    });
    await expect(
      installGuide.getByRole("heading", {
        name: "Install a published workflow",
      }),
    ).toBeVisible();
    await installGuide
      .getByRole("button", { name: "Return to dashboard" })
      .click();
    await expect(prompt).toHaveValue(selectedPrompt);
  } finally {
    await client?.close();
    await mcp?.close();
    await service.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
