import { canonicalHumanDecision } from "@realityjunky/badger/runtime-contract";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  createWorkflowRuntime,
  previewRunDecision,
  parseWorkflowRuntimeReport,
  workflowRuntimeReportEnvelope,
  workflowRuntimeSchemas,
  type WorkflowRunReport,
} from "@realityjunky/badger/workflow-runtime";
import { createBadgerMcp } from "../src/index.js";
import { startPlanningService } from "../../server/test/fixtures/planning.js";
import {
  publishedFixture,
  operator,
  receiptPlan,
  decisionPlan,
} from "../../server/test/fixtures/runs.js";
import { frozenReport } from "../../kernel/test/fixtures/runtime-contract.js";

import { conflictingReports } from "../../kernel/test/fixtures/conformance.js";
const execute = promisify(execFile);
it.each(["receipt", "decision"])(
  "preserves %s reports, findings and recovery through the package, Operator MCP and HTTP mirror",
  async (scenario) => {
    const projectRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "badger-contract-"),
    );
    const service = await startPlanningService(new Date().toISOString());
    const client = new Client({ name: "contract", version: "1" });
    let server: ReturnType<typeof createBadgerMcp> | undefined;
    try {
      const fixture = await publishedFixture(
        service,
        scenario === "receipt" ? receiptPlan : decisionPlan,
      );
      const local = { projectRoot, runId: "baseline" };
      const target = { kind: "standalone" as const, ...local };
      const published = {
        workflowId: fixture.workflow.id,
        publicationId: fixture.publication.id,
        packageHash: fixture.publication.packageHash,
      };
      const deliveries: WorkflowRunReport[] = [];
      const stream = new Map<number, WorkflowRunReport["events"][number]>();
      server = createBadgerMcp({
        url: service.baseUrl,
        token: fixture.operatorToken,
        agentHost: "Planning Agent",
        profile: "operator",
        fetch: async (url, init) => {
          const response = await fetch(url, init);
          if (
            response.ok &&
            init.method === "POST" &&
            url.endsWith("/events")
          ) {
            const payload = JSON.parse(String(init.body));
            for (const event of payload.events)
              stream.set(event.sequence, event);
            if (payload.projection)
              deliveries.push({
                projection: payload.projection,
                continuation: payload.continuation,
                events: [...stream.values()],
                lastSequence: payload.lastSequence,
              });
          }
          return response;
        },
      });
      const [host, agent] = InMemoryTransport.createLinkedPair();
      await server.connect(host);
      await client.connect(agent);
      const submitTool = (await client.listTools()).tools.find(
        (tool) => tool.name === "submit",
      )!;
      expect(submitTool.inputSchema.properties).toHaveProperty("submission");
      const call = async (name: string, args: Record<string, unknown> = {}) => {
        const reply = await client.callTool({
          name,
          arguments: { ...local, ...args },
        });
        const value = (reply.content as { text: string }[])[0].text;
        expect(reply.isError, value).not.toBe(true);
        const parsed = JSON.parse(value);
        return parsed.localFile
          ? JSON.parse(await fs.readFile(parsed.localFile, "utf8"))
          : parsed;
      };
      const outputs = path.join(projectRoot, "outputs");
      await fs.mkdir(outputs);
      const result = await call("start", {
        ...published,
        hostLabel: "Lab",
        confirmed: true,
        ...(scenario === "receipt" ? { externalRoots: { outputs } } : {}),
      });
      const route = "/runs/" + result.runUrl.split("/").at(-1);
      const read = async () =>
        (await fixture.call(route, "GET", undefined, operator)).run;
      const script = path.join(
        projectRoot,
        ".badger/packages",
        published.packageHash,
        "scripts/workflow-state.mjs",
      );
      const runScript = async (...args: string[]) =>
        JSON.parse(
          (
            await execute(process.execPath, [
              script,
              ...args,
              "--project",
              projectRoot,
              "--run-id",
              local.runId,
              "--json",
            ])
          ).stdout,
        );
      const runtime = createWorkflowRuntime();
      async function compare(
        reply: typeof result,
        stage: "started" | "awaiting-decision" | "completed",
      ) {
        const expected = JSON.parse(
          JSON.stringify(await runtime.readReport(target)),
        ) as WorkflowRunReport;
        const frozen = await frozenReport(stage);
        expect(expected.continuation.disposition).toEqual(
          frozen.continuation.disposition,
        );
        expect(expected.continuation.findings.map((item) => item.code)).toEqual(
          frozen.continuation.findings.map((item) => item.code),
        );
        expect(reply.continuation).toStrictEqual(expected.continuation);
        expect(await runScript("report")).toStrictEqual(expected);
        expect(await runScript("report", "v1")).toStrictEqual(
          workflowRuntimeReportEnvelope(expected),
        );
        await expect
          .poll(() => deliveries.at(-1)?.lastSequence, { timeout: 10000 })
          .toBe(expected.lastSequence);
        expect(deliveries.at(-1)).toStrictEqual(expected);
        const mirrored = await read();
        const { projection, continuation, events, lastSequence } = mirrored;
        expect({
          projection,
          continuation,
          events,
          lastSequence,
        }).toStrictEqual(expected);
        expect(
          parseWorkflowRuntimeReport({
            projection,
            continuation,
            events,
            lastSequence,
          }),
        ).toStrictEqual(expected);
        expect(mirrored.integrityFindings).toEqual([]);
        for (const conflict of conflictingReports(expected))
          expect(() => parseWorkflowRuntimeReport(conflict)).toThrow();
        return expected;
      }
      const waiting = await compare(
        result,
        scenario === "receipt" ? "started" : "awaiting-decision",
      );
      const before = waiting.continuation;
      expect(await runScript("recover")).toStrictEqual(before);
      expect(await runtime.recover(target)).toEqual(before);
      const recovered = await call("recover");
      expect(recovered.continuation).toStrictEqual(before);
      await expect
        .poll(async () => (await read()).recovery?.outcome, { timeout: 10000 })
        .toBe("settled");
      expect((await read()).needsRecovery).toBe(false);
      expect(await runtime.readReport(target)).toEqual(waiting);
      const post = (body: unknown, status = 200) =>
        fixture.call(
          route + "/events",
          "POST",
          body,
          operator,
          status,
          fixture.operatorToken,
        );
      await post(waiting);
      await post(
        { ...waiting, continuation: { ...before, unexpected: true } },
        400,
      );
      await post(
        {
          ...waiting,
          projection: {
            ...waiting.projection,
            execution: { ...before.execution, runtimeBuildId: "unknown-build" },
          },
        },
        409,
      );
      expect((await read()).lastSequence).toBe(waiting.lastSequence);
      await post(waiting);
      let completed;
      if (scenario === "receipt") {
        const submission = {
          runId: before.runId,
          actionId: before.pendingAction!.id,
          nodeId: before.currentNode,
          revision: before.revision,
          execution: before.execution,
          status: "succeeded",
          summary: "Report ready.",
          evidence: { summary: "Reviewed inputs." },
        };
        const blocked = await call("submit", { submission });
        expect(blocked.continuation.disposition).toBe("blocked");
        expect(
          (
            await runtime.submit(
              target,
              submission as Parameters<typeof runtime.submit>[1],
            )
          ).findings,
        ).toEqual(blocked.continuation.findings);
        expect(
          (
            await runScript(
              "record",
              "report",
              JSON.stringify(submission.evidence),
            )
          ).findings,
        ).toEqual(blocked.continuation.findings);
        expect((await read()).continuation).toStrictEqual(before);
        await fs.writeFile(
          path.join(outputs, "result.bin"),
          "Synthetic report.\n",
        );
        completed = await call("submit", {
          submission: { ...submission, artifacts: { result: "result.bin" } },
        });
      } else {
        const gate = (
          await fixture.call(route + "/gates", "GET", undefined, operator)
        ).gates[0];
        const answer = {
          choiceId: "release",
          inputs: { ticket: "REL-1" },
          rationale: "The report matches the review.",
        };
        const gateUrl = route + "/gates/" + gate.id;
        const { preview } = await fixture.call(
          gateUrl + "/preview",
          "POST",
          answer,
          operator,
        );
        const { answer: committed } = await fixture.call(
          gateUrl + "/answer",
          "POST",
          {
            ...answer,
            confirmed: true,
            confirmationHash: preview.confirmationHash,
            requestId: "sign-off",
          },
          operator,
        );
        const retry = {
          ...answer,
          confirmed: true,
          confirmationHash: preview.confirmationHash,
          requestId: "sign-off",
        };
        expect(
          (await fixture.call(gateUrl + "/answer", "POST", retry, operator))
            .answer,
        ).toStrictEqual(committed);
        await fixture.call(
          gateUrl + "/answer",
          "POST",
          { ...retry, confirmationHash: "0".repeat(64) },
          operator,
          409,
        );
        const localPreview = previewRunDecision(
          before,
          gate.id,
          answer,
          committed.submission.reviewer,
          preview.decision.expiresAt,
        );
        expect(canonicalHumanDecision(localPreview.decision)).toEqual(
          canonicalHumanDecision(preview.decision),
        );
        const decision = committed.decision;
        for (const change of [
          { policyRevision: "changed" },
          {
            target: {
              ...decision.target,
              execution: { ...before.execution, packageHash: "changed" },
            },
          },
          { evidence: { ...decision.evidence, scope: "changed" } },
          { target: { ...decision.target, actionId: "new-action" } },
          { expiresAt: "2000-01-01T00:00:00.000Z" },
          { answer: { ...answer, rationale: "Changed" } },
          { attestation: { ...decision.attestation, actorId: "other" } },
        ]) {
          await expect(
            runtime.submit(target, committed.submission, {
              ...decision,
              ...change,
            }),
          ).rejects.toThrow();
          expect(await runtime.readReport(target)).toEqual(waiting);
        }
        completed = await call("next");
      }
      const done = await compare(completed, "completed");
      expect(
        done.projection.artifactReceipts.length +
          done.continuation.decisionReceipts.length,
      ).toBe(1);
      await post(
        { ...waiting, events: [], lastSequence: done.lastSequence },
        409,
      );
      expect((await read()).continuation).toStrictEqual(done.continuation);
      expect(workflowRuntimeSchemas.report.parse(done)).toStrictEqual(done);
    } finally {
      await client.close();
      await server?.close();
      await service.close();
      await fs.rm(projectRoot, { recursive: true, force: true });
    }
  },
  120000,
);
