import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer, type AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { startTestService } from "../../server/src/testing/index.js";
import { createBadgerMcp } from "../../mcp/src/index.js";
import { publishedFixture, operator } from "../../server/test/fixtures/runs.js";

import { phaseDefinition } from "../../kernel/test/fixtures/phase-contract.js";
import type { WorkflowContinuation } from "@realityjunky/badger/workflow-runtime";
test("selects a sealed source and separately accepts and authorizes target versions", async ({
  page,
  context,
}) => {
  test.setTimeout(180_000);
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
    const publication = await publishedFixture(
      service,
      (plan) => {
        const input = phaseDefinition();
        for (const node of input.customNodes)
          if (node.implementation) node.implementation.skill = "prepare";
        Object.assign(plan.workflow, {
          customNodes: input.customNodes,
          routing: input.routing,
          outputSchemas: input.outputSchemas,
          phaseHandoffs: input.phaseHandoffs,
        });
      },
      phaseDefinition().customNodes.map((node) => node.id),
    );

    mcp = createBadgerMcp({
      url: service.baseUrl,
      token: publication.operatorToken,
      agentHost: "Planning Agent",
      profile: "operator",
    });
    const [host, agent] = InMemoryTransport.createLinkedPair();
    await mcp.connect(agent);
    client = new Client({ name: "browser-operator", version: "1" });
    await client.connect(host);
    const tool = async (name: string, args: Record<string, unknown>) => {
      const result = await client!.callTool({ name, arguments: args });
      expect(result.isError, JSON.stringify(result)).not.toBe(true);
      return JSON.parse((result.content as { text: string }[])[0].text);
    };

    await context.setExtraHTTPHeaders({
      "x-badger-test-person": JSON.stringify(operator),
    });
    const published = {
      workflowId: publication.workflow.id,
      publicationId: publication.publication.id,
      packageHash: publication.publication.packageHash,
    };
    const start = { ...published, hostLabel: "Local host", confirmed: true };
    const drive = async (
      runId: string,
      initial: Awaited<ReturnType<typeof tool>>,
      finish: boolean,
    ) => {
      const local = { projectRoot: root, runId };
      let current: WorkflowContinuation = initial.continuation;
      const decisions: string[] = [];
      const route = "/runs/" + initial.runUrl.split("/").at(-1);
      for (
        let count = 0;
        current.disposition !== "done" && count < 12;
        count++
      ) {
        const node = current.currentNode!;
        if (current.pendingAction?.type === "ask_user") {
          await expect
            .poll(
              async () =>
                (
                  await publication.call(
                    route + "/gates",
                    "GET",
                    undefined,
                    operator,
                  )
                ).gates.some(
                  (gate: { state: string; actionId: string }) =>
                    gate.state === "open" &&
                    gate.actionId === current.pendingAction!.id,
                ),
              { timeout: 15000 },
            )
            .toBe(true);
          await page.goto(initial.runUrl);
          await page.getByTestId("language-switch").click();
          await page
            .getByRole("menuitem", { name: "English", exact: true })
            .click();
          await expect(
            page.getByText("Proceed?", { exact: true }),
          ).toBeVisible();
          if (!finish) {
            const summary = page.getByText("Phase entry and preview", {
              exact: false,
            });
            await summary.click();
            await expect(
              page.getByText(current.phaseEntry!.previewHash, { exact: true }),
            ).toBeVisible();
          }
          await page.getByLabel("Decision", { exact: true }).click();
          const choice = finish && node === "authorize" ? "Finish" : "Proceed";
          await page
            .locator(".ant-select-item-option-content")
            .filter({ hasText: choice })
            .first()
            .click();
          await page
            .getByRole("button", { name: "Review answer", exact: true })
            .click();
          const dialog = page.getByRole("dialog");
          await expect(dialog).toBeVisible();
          await expect(dialog).not.toContainText("private-marker");
          await dialog
            .getByRole("button", { name: "Confirm answer", exact: true })
            .click();
          await expect(page.getByText(/Answer recorded/)).toBeVisible();
          decisions.push(node);
          current = (await tool("next", local)).continuation;
        } else {
          const artifacts: Record<string, string> = {};
          if (["draft", "seal", "combine", "prepare"].includes(node)) {
            const relative = "files/" + node + ".json";
            const runRoot = path.join(root, ".badger", "runs", runId);
            await fs.mkdir(path.join(runRoot, "files"), { recursive: true });
            await fs.writeFile(
              path.join(runRoot, relative),
              JSON.stringify({ node, runId, marker: "private-marker" }),
            );
            artifacts[node + ".data"] = relative;
          }
          let evidence;
          if (node === "combine" && current.phaseEntry?.count === 2) {
            await page.goto(initial.runUrl);
            await page.getByTestId("language-switch").click();
            await page
              .getByRole("menuitem", { name: "English", exact: true })
              .click();
            const review = page.getByRole("region", {
              name: "Source differences",
            });
            await expect(review).toBeVisible({ timeout: 15000 });
            await expect(review).toContainText("original");
            await expect(review).toContainText("second");
            await expect(review).not.toContainText("private-marker");
            const keep = review.getByRole("checkbox", {
              name: /Keep each version separate/,
            });
            const answer = review
              .locator("code")
              .filter({ hasText: "phaseDispositions" });
            await expect(answer).toHaveCount(0);
            await keep.check();
            await expect(answer).toBeVisible();
            await keep.uncheck();
            await expect(answer).toHaveCount(0);
            await keep.check();
            evidence = JSON.parse((await answer.textContent())!);
            expect(evidence.phaseDispositions[0].variants).toHaveLength(2);
          }
          current = (
            await tool("submit", {
              ...local,
              submission: {
                runId,
                nodeId: node,
                actionId: current.pendingAction!.id,
                execution: current.execution,
                revision: current.revision,
                attemptId: current.attemptId,
                cycleId: current.cycleId,
                status: "succeeded",
                summary: node,
                ...(evidence ? { evidence } : {}),
                ...(Object.keys(artifacts).length ? { artifacts } : {}),
              },
            })
          ).continuation;
        }
        expect(current.disposition).not.toBe("blocked");
      }
      expect(current.disposition).toBe("done");
      expect(decisions).toEqual(
        finish ? ["review", "authorize"] : ["accept", "authorize"],
      );
      await expect
        .poll(
          async () =>
            (await publication.call(route, "GET", undefined, operator)).run
              .continuation?.disposition,
          { timeout: 15000 },
        )
        .toBe("done");
    };
    await drive(
      "original",
      await tool("start", { ...start, projectRoot: root, runId: "original" }),
      true,
    );
    service.clock.advance(61_000);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(service.baseUrl + "/runs");
    await page
      .getByText("New Run from reviewed results", { exact: true })
      .click();
    await page.getByRole("checkbox", { name: /original/ }).check();
    const output = page
      .locator("details code")
      .filter({ hasText: "handoffSources" });
    await expect(output).toBeVisible();
    const fields = JSON.parse((await output.textContent())!);
    expect(fields.handoffSources).toEqual(["original"]);
    await page.getByTestId("language-switch").click();
    await page.getByRole("menuitem", { name: "中文", exact: true }).click();
    await expect(
      page.getByText("从已审结果新建运行", { exact: true }),
    ).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 720 });
    const target = { projectRoot: root, runId: "receiver" };
    const { preview } = await tool("status", { ...target, ...fields });
    expect(JSON.stringify(preview)).not.toContain("private-marker");
    const started = await tool("start", {
      ...target,
      ...start,
      handoff: {
        sources: fields.handoffSources,
        previewHash: preview.previewHash,
        requestId: "reviewed-target",
      },
    });
    await drive("receiver", started, false);
    service.clock.advance(61000);
    await drive(
      "second",
      await tool("start", { ...start, projectRoot: root, runId: "second" }),
      true,
    );
    service.clock.advance(61000);
    await page.goto(service.baseUrl + "/runs");
    await page
      .getByText("New Run from reviewed results", { exact: true })
      .click();
    await page.getByRole("checkbox", { name: /second/ }).check();
    await page.getByRole("checkbox", { name: /original/ }).check();
    const combined = JSON.parse((await output.textContent())!);
    expect(combined.handoffSources).toEqual(["original", "second"]);
    const next = { projectRoot: root, runId: "combined" };
    const multi = await tool("status", { ...combined, ...next });
    expect(multi.preview.reconciliation.conflicts).toHaveLength(1);
    await drive(
      "combined",
      await tool("start", {
        ...start,
        ...next,
        handoff: {
          sources: combined.handoffSources,
          previewHash: multi.preview.previewHash,
          requestId: "combined-target",
        },
      }),
      false,
    );
  } finally {
    await client?.close();
    await mcp?.close();
    await service.close();
    await fs.rm(root, { recursive: true, force: true });
  }
});
