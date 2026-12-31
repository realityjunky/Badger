import { it, expect } from "vitest";
import {
  commitHostPlan,
  previewInstall,
  previewUninstall,
} from "@realityjunky/badger-hosts";
import {
  operationHosts,
  installationScopes,
} from "@realityjunky/badger/operations";
import { workflowRuntimePin } from "@realityjunky/badger/workflow-runtime";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createBadgerMcp } from "../src/index.js";
import { phaseDefinition } from "../../kernel/test/fixtures/phase-contract.js";
import { publishedFixture, operator } from "../../server/test/fixtures/runs.js";
import { startPlanningService } from "../../server/test/fixtures/planning.js";
import { hashDirectory, canonicalHash } from "@realityjunky/badger";
import { createWorkflowRuntime } from "@realityjunky/badger/workflow-runtime";
import type { WorkflowContinuation } from "@realityjunky/badger/workflow-runtime";

it("admits an exact reviewed publication over a connected Operator installation", async () => {
  const projectRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "connected-phase-"),
  );
  const service = await startPlanningService(new Date().toISOString());
  const client = new Client({ name: "phase", version: "1" });
  let server: ReturnType<typeof createBadgerMcp> | undefined;
  try {
    const fixture = await publishedFixture(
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
    let fault:
      | "expired"
      | "policy"
      | "pin"
      | "superseded"
      | "revoked"
      | "foreign"
      | "stale"
      | "missing"
      | undefined;
    server = createBadgerMcp({
      fetch: async (url, init) => {
        if (!fault || !url.endsWith("?phaseSource=1")) return fetch(url, init);
        if (fault === "expired")
          return Response.json(
            { error: { code: "unauthenticated", message: "Expired" } },
            { status: 401 },
          );
        if (fault === "revoked")
          return Response.json(
            { error: { code: "denied", message: "Access revoked" } },
            { status: 403 },
          );
        const response = await fetch(url, init);
        if (!response.ok) return response;
        const report = await response.json();
        if (fault === "policy") report.proofHash = "f".repeat(64);
        if (fault === "pin") report.run.execution.runtimeBuildId = "retired";
        if (fault === "superseded")
          report.run.projection.currentArtifactVersions = {};
        if (fault === "missing") delete report.proofHash;
        if (fault === "foreign")
          report.run.continuation.decisionReceipts[0].runId = "foreign";
        if (fault === "stale") report.run.lastSequence -= 1;
        return Response.json(report);
      },
      url: service.baseUrl,
      agentHost: "Planning Agent",
      profile: "operator",
      token: fixture.operatorToken,
    });
    const [host, agent] = InMemoryTransport.createLinkedPair();
    await server.connect(host);
    await client.connect(agent);
    const published = {
      publicationId: fixture.publication.id,
      packageHash: fixture.publication.packageHash,
      workflowId: fixture.workflow.id,
    };
    const call = async (
      name: string,
      runId: string,
      extra: Record<string, unknown> = {},
    ) => {
      const result = await client.callTool({
        name,
        arguments: { projectRoot, runId, ...extra },
      });
      const text = (result.content as { text: string }[])[0].text;
      if (result.isError) throw Error(text);
      return JSON.parse(text);
    };
    const release = await fixture.call(
      "/workflows/" +
        published.workflowId +
        "/publications/" +
        published.publicationId +
        "/package?packageHash=" +
        published.packageHash,
      "GET",
      undefined,
      operator,
    );
    expect(release.snapshot.packageHash).toBe(fixture.assembled.packageHash);
    expect(release.publication.runtimeCompatibility).toEqual(
      workflowRuntimePin(2),
    );
    const start = { ...published, confirmed: true, hostLabel: "Phase host" };
    const root = (runId: string) =>
      path.join(projectRoot, ".badger", "runs", runId);
    const drive = async (
      runId: string,
      initial: Awaited<ReturnType<typeof call>>,
      finish: boolean,
    ) => {
      let current: WorkflowContinuation = initial.continuation;
      const route = "/runs/" + initial.runUrl.split("/").at(-1);
      for (
        let count = 0;
        current.disposition !== "done" && count < 12;
        count++
      ) {
        const node = current.currentNode!;
        if (current.pendingAction?.type === "ask_user") {
          const gate = async () =>
            (
              await fixture.call(route + "/gates", "GET", undefined, operator)
            ).gates.find((entry: { state: string }) => entry.state === "open");
          await expect.poll(gate, { timeout: 15000 }).toBeTruthy();
          const gateUrl = route + "/gates/" + (await gate()).id;
          const choiceId = node === "authorize" && finish ? "stop" : "yes";
          const { preview } = await fixture.call(
            gateUrl + "/preview",
            "POST",
            { choiceId },
            operator,
          );
          const answer = {
            choiceId,
            confirmed: true,
            confirmationHash: preview.confirmationHash,
            requestId: runId + "-" + node,
          };
          await fixture.call(
            gateUrl + "/answer",
            "POST",
            answer,
            operator,
            403,
            fixture.operatorToken,
          );
          await fixture.call(gateUrl + "/answer", "POST", answer, operator);
          current = (await call("next", runId)).continuation;
        } else {
          const artifacts: Record<string, string> = {};
          if (["draft", "seal", "combine", "prepare"].includes(node)) {
            await fs.mkdir(path.join(root(runId), "files"), {
              recursive: true,
            });
            const relative = "files/" + node + ".json";
            await fs.writeFile(
              path.join(root(runId), relative),
              JSON.stringify({ marker: "local-only", node, runId }),
            );
            artifacts[node + ".data"] = relative;
          }
          const conflicts =
            node === "combine"
              ? JSON.parse(
                  await fs.readFile(
                    path.join(root(runId), "files/admit.json"),
                    "utf8",
                  ),
                ).reconciliation.conflicts
              : [];
          const submission = {
            runId,
            actionId: current.pendingAction!.id,
            revision: current.revision,
            nodeId: node,
            attemptId: current.attemptId,
            cycleId: current.cycleId,
            execution: current.execution,
            status: "succeeded",
            summary: node,
            ...(Object.keys(artifacts).length ? { artifacts } : {}),
          };
          if (node === "admit" && runId === "receiver") {
            const location = {
              kind: "standalone" as const,
              projectRoot,
              runId,
            };
            const localRuntime = createWorkflowRuntime();
            for (const failure of [
              "expired",
              "revoked",
              "policy",
              "pin",
              "superseded",
              "foreign",
              "stale",
              "missing",
            ] as const) {
              fault = failure;
              await expect(
                call("submit", runId, { submission }),
              ).rejects.toThrow();
              fault = undefined;
              expect(await localRuntime.inspect(location)).toMatchObject({
                revision: current.revision,
                currentNode: "admit",
                artifactVersions: [],
                decisionReceipts: [],
              });
              await expect(
                fs.stat(path.join(root(runId), "files/admit.json")),
              ).rejects.toMatchObject({ code: "ENOENT" });
            }
            service.clock.advance(61_000);
          }
          if (conflicts.length) {
            await expect(call("submit", runId, { submission })).rejects.toThrow(
              /reconciliation/i,
            );
            const phaseDispositions = conflicts.map(
              (entry: { boundary: string; variants: string[] }) => ({
                ...entry,
                disposition: "keep-distinct",
              }),
            );
            current = (
              await call("submit", runId, {
                submission: { ...submission, evidence: { phaseDispositions } },
              })
            ).continuation;
          } else
            current = (await call("submit", runId, { submission }))
              .continuation;
        }
        expect(current.disposition, JSON.stringify(current.findings)).not.toBe(
          "blocked",
        );
      }
      expect(current.disposition).toBe("done");
      await expect
        .poll(
          async () => {
            const mirror = (
              await fixture.call(route, "GET", undefined, operator)
            ).run;
            const status = await call("status", runId);
            return {
              disposition: mirror.continuation?.disposition,
              error: status.reporting?.error ?? null,
            };
          },
          { timeout: 20000, interval: 750 },
        )
        .toEqual({ disposition: "done", error: null });
      return current;
    };
    await drive("source", await call("start", "source", start), true);
    service.clock.advance(61_000);
    const query = { ...published, handoffSources: ["source"] };
    const { preview } = await call("status", "receiver", query);
    expect(JSON.stringify(preview)).not.toContain("local-only");
    const sourceEvidence = async () => {
      const report = await createWorkflowRuntime().readReport({
        kind: "standalone",
        projectRoot,
        runId: "source",
      });
      const directory = root("source");
      const files = (await fs.readdir(directory, { recursive: true })).sort();
      const records = [];
      for (const file of files) {
        const relative = file.split(path.sep).join("/");
        if (relative.startsWith(".badger/mcp-queue.")) continue;
        const full = path.join(directory, file);
        if ((await fs.lstat(full)).isFile())
          records.push([
            relative,
            canonicalHash((await fs.readFile(full)).toString("base64")),
          ]);
      }
      return {
        report: canonicalHash(report),
        records,
        artifacts: await hashDirectory(path.join(directory, "files")),
        seals: await hashDirectory(
          path.join(directory, ".badger", "phase-seals"),
        ),
      };
    };
    const digest = await sourceEvidence();
    const request = {
      ...start,
      handoff: {
        sources: ["source"],
        previewHash: preview.previewHash,
        requestId: "start-target",
      },
    };
    for (const failure of ["revoked", "foreign", "stale", "missing"] as const) {
      fault = failure;
      await expect(call("status", "receiver", query)).rejects.toThrow();
    }
    fault = undefined;
    await expect(
      call("status", "receiver", { ...query, packageHash: "0".repeat(64) }),
    ).rejects.toThrow();
    await expect(
      call("status", "receiver", { ...query, testRun: true }),
    ).rejects.toThrow();
    service.clock.advance(61_000);
    const starts = await Promise.allSettled([
      call("start", "receiver", request),
      call("start", "receiver", request),
    ]);
    const accepted = starts
      .filter((entry) => entry.status === "fulfilled")
      .map((entry) => entry.value);
    expect(accepted.length).toBeGreaterThan(0);
    expect(new Set(accepted.map((entry) => entry.runUrl)).size).toBe(1);
    const initial = accepted[0];
    expect((await call("start", "receiver", request)).runUrl).toBe(
      initial.runUrl,
    );
    await expect(
      call("start", "receiver", {
        ...request,
        handoff: { ...request.handoff, previewHash: "0".repeat(64) },
      }),
    ).rejects.toThrow();
    const done = await drive("receiver", initial, false);
    const receiverReport = await createWorkflowRuntime().readReport({
      kind: "standalone",
      projectRoot,
      runId: "receiver",
    });
    expect(
      receiverReport?.events.filter((event) => event.type === "run_started"),
    ).toHaveLength(1);
    expect(
      done.artifactVersions.filter(
        (version) => version.artifactId === "admit.data",
      ),
    ).toHaveLength(1);
    expect(done.decisionReceipts.map((item) => item.decisionId)).toEqual([
      "accept",
      "authorize",
    ]);
    expect(
      done.artifactVersions.every((item) => item.producer.runId === "receiver"),
    ).toBe(true);
    expect(await sourceEvidence()).toEqual(digest);
    expect(JSON.stringify(done)).not.toContain("local-only");
    service.clock.advance(61_000);
    await drive("second", await call("start", "second", start), true);
    service.clock.advance(61_000);
    for (const handoffSources of [
      [],
      ["source", "source"],
      ["source", "second", "third"],
      ["receiver"],
    ]) {
      await expect(
        call("status", "many", { ...published, handoffSources }),
      ).rejects.toThrow();
    }
    const sources = ["source", "second"];
    const multiple = await call("status", "many", {
      ...published,
      handoffSources: sources,
    });
    const reversed = await call("status", "many", {
      ...published,
      handoffSources: [...sources].reverse(),
    });
    expect(multiple.preview).toEqual(reversed.preview);
    expect(multiple.preview.reconciliation.conflicts).toHaveLength(1);
    expect(JSON.stringify(multiple.preview)).not.toContain("local-only");
    service.clock.advance(61_000);
    const manyStart = await call("start", "many", {
      ...start,
      handoff: {
        sources,
        previewHash: multiple.preview.previewHash,
        requestId: "multiple",
      },
    });
    const combined = await drive("many", manyStart, false);
    expect(
      combined.artifactVersions.every(
        (version) => version.producer.runId === "many",
      ),
    ).toBe(true);
    expect(
      combined.decisionReceipts.map((receipt) => receipt.decisionId),
    ).toEqual(["accept", "authorize"]);
    expect(await sourceEvidence()).toEqual(digest);
    service.clock.advance(61_000);
    await drive("continued", await call("start", "continued", start), false);
    const originalReport = await createWorkflowRuntime().readReport({
      kind: "standalone",
      projectRoot,
      runId: "receiver",
    });
    for (const host of operationHosts)
      for (const scope of installationScopes) {
        const homeRoot = path.join(projectRoot, host, scope, "home");
        const installRoot = path.join(projectRoot, host, scope, "project");
        for (const directory of [homeRoot, installRoot])
          await fs.mkdir(directory, { recursive: true });
        const target = {
          host,
          scope,
          homeRoot,
          projectRoot: installRoot,
          ...(host === "generic" ? { skillsDir: ".skills" } : {}),
        };
        const plan = await previewInstall({
          target,
          publication: published,
          snapshot: release.snapshot,
          deploymentUrl: service.baseUrl,
          command: process.execPath,
          args: ["badger-mcp"],
        });
        expect(plan.preview.runtimeCompatibility).toEqual(
          workflowRuntimePin(2),
        );
        await expect(
          commitHostPlan(plan, { digest: "0".repeat(64), confirmed: true }),
        ).rejects.toThrow();
        await commitHostPlan(plan, {
          digest: plan.preview.digest,
          confirmed: true,
        });
        const directory = plan.preview.packageDirectory;
        expect(await hashDirectory(directory)).toBe(published.packageHash);
        const script = path.join(directory, "scripts/workflow-state.mjs");
        const result = await promisify(execFile)(
          process.execPath,
          [
            script,
            "report",
            "--project",
            projectRoot,
            "--run-id",
            "receiver",
            "--json",
          ],
          { maxBuffer: 16 * 1024 * 1024 },
        );
        expect(JSON.parse(result.stdout)).toEqual(
          JSON.parse(JSON.stringify(originalReport)),
        );
        const uninstall = await previewUninstall({
          target,
          workflowId: published.workflowId,
        });
        await commitHostPlan(uninstall, {
          confirmed: true,
          digest: uninstall.preview.digest,
        });
        await expect(fs.stat(directory)).rejects.toMatchObject({
          code: "ENOENT",
        });
      }
  } finally {
    await client.close();
    await server?.close();
    await service.close();
    await fs.rm(projectRoot, { recursive: true, force: true });
  }
}, 180000);
