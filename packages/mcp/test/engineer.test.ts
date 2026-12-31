import { tokenRoles } from "../../server/test/fixtures/token-roles.js";
import { afterEach, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  startTestService,
  type TestService,
} from "@realityjunky/badger-server/testing";
import { createBadgerMcp, createEngineerMcp } from "../src/index.js";
import { BadgerApi } from "../src/api.js";
import { claimJob } from "../src/jobs.js";
import { LocalDraftingSessions } from "../src/drafting-sessions.js";
import { canonicalHash, type FactoryPlan } from "@realityjunky/badger";

it("prefills a new writer's contract and preserves saved suggestions on a fresh claim", async () => {
  const node = {
    id: "review",
    artifactPath: "../report-review/SKILL.md",
    contractMarkdown: "### Workflow contract\n\n- Guardrail: report-check.",
  };
  const hashes = { authoringInputHash: "a".repeat(64) };
  const contextBundle = {
    pins: [],
    authoring: {
      mapped: true,
      files: [],
      handoff: { lane: "workflow-entry", hashes },
      companion: { handoff: { hashes, nodeContext: [node] } },
    },
  };
  for (const [reuse, previous] of [
    [false, null],
    [true, { saved: "previously submitted" }],
    [true, null],
  ] as const) {
    if (reuse)
      Object.assign(contextBundle.authoring, {
        priorGuidance: [
          {
            lane: "workflow-entry",
            artifacts: [{ path: "SKILL.md", content: "Entry" }],
          },
          {
            lane: "skill-core",
            artifacts: [
              {
                path: node.artifactPath,
                content: "Reviewed instructions\n" + node.contractMarkdown,
              },
              { path: "removed", content: "obsolete" },
            ],
          },
        ],
      });
    const api = new BadgerApi({
      url: "http://127.0.0.1",
      token: "fixture",
      agentHost: "fixture",
      fetch: async () =>
        Response.json({
          instructions: "Fill the writer lane.",
          contextBundle,
          skills: [],
          files: [],
          job: {
            id: "writer",
            kind: "authoring-lane",
            status: "claimed",
            revision: 2,
            outputSchema: { type: "object" },
            contextHash: canonicalHash(contextBundle),
            result: previous,
            review: null,
            lease: {
              id: "fixture-lease",
              until: new Date(Date.now() + 60000).toISOString(),
            },
          },
        }),
    });
    const sessions = new LocalDraftingSessions(api);
    try {
      const claim = await claimJob(
        api,
        {
          workflowId: "workflow",
          versionId: "version",
          jobId: "writer",
          revision: 1,
        },
        sessions,
      );
      folders.push(claim.folder);
      const result = JSON.parse(await fs.readFile(claim.resultFile, "utf8"));
      expect(claim.hasPreviousSuggestions).toBe(previous !== null);
      if (previous) expect(result).toEqual(previous);
      else {
        expect(result.nodeGuidance.artifacts).toEqual([
          {
            path: node.artifactPath,
            content: reuse
              ? "Reviewed instructions\n" + node.contractMarkdown
              : node.contractMarkdown,
          },
        ]);
        expect(result.laneOutput.artifacts[0].content).toBe(
          reuse ? "Entry" : "",
        );
        expect(result.packageReview).toBeUndefined();
        expect(result.nodeGuidance.status).toBeUndefined();
      }
    } finally {
      await sessions.close();
    }
  }
});

let service: TestService;
const clients: Client[] = [];
const folders: string[] = [];
afterEach(async () => {
  for (const client of clients.splice(0)) await client.close();
  vi.useRealTimers();
  for (const folder of folders.splice(0))
    await fs.rm(folder, { recursive: true, force: true });
  await service?.close();
});
async function request(route: string, method = "GET", body?: unknown) {
  const response = await service.request(`/api/v1${route}`, {
    method,
    headers: { origin: service.baseUrl, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const value = await response.json();
  expect(response.ok, JSON.stringify(value)).toBe(true);
  return value;
}
async function connect(
  scopes = ["engineer"],
  profile: "engineer" | "auto" = "engineer",
) {
  const { secret } = await request("/me/tokens", "POST", {
    workflowRoles: await tokenRoles(service),
    name: "Engineer Agent",
    scopes,
  });
  const server = createBadgerMcp({
    url: service.baseUrl,
    token: secret,
    agentHost: "Engineer Agent",
    profile,
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  const client = new Client({ name: "Engineer Agent", version: "1" });
  clients.push(client);
  await client.connect(a);
  return client;
}
async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
) {
  const response = await client.callTool({ name, arguments: args });
  expect(response.isError, JSON.stringify(response)).not.toBe(true);
  return JSON.parse((response.content as { text: string }[])[0].text);
}

const catalogInstruction =
  "---\nname: describe-inventory\ndescription: Describe one catalog item\n---\nRead a catalog row. Write an item notice.\n";

async function pinCatalog(files: Record<string, string | Buffer> = {}) {
  service = await startTestService({ mode: "local" });
  const { group } = await request("/groups", "POST", { name: "Catalog team" });
  const { workflow, version } = await request("/workflows", "POST", {
    groupId: group.id,
    name: "catalog-notices",
    goal: "Prepare catalog notices",
    intent: "new-skill",
    locale: "en",
  });
  const { skill } = await request("/skills", "POST", {
    groupId: group.id,
    name: "describe-inventory",
  });
  const upload = {
    files: Object.entries({ "SKILL.md": catalogInstruction, ...files }).map(
      ([path, content]) => ({
        path,
        content: Buffer.from(content).toString("base64"),
      }),
    ),
  };
  const skillPath = `/skills/${skill.id}`;
  const { preview } = await request(
    `${skillPath}/upload-preview`,
    "POST",
    upload,
  );
  await request(`${skillPath}/versions`, "POST", {
    ...upload,
    confirmed: true,
    expectedHash: preview.hash,
  });
  const context = { workflowId: workflow.id, versionId: version.id };
  const base = `/workflows/${workflow.id}/versions/${version.id}`;
  await request(`${base}/pins`, "POST", {
    skillId: skill.id,
    hash: preview.hash,
  });
  await service.runSourceCheckJobs();
  return { workflow, version, skill, preview, context, base };
}

it("opens an Engineer's working dossier job for the exact checked pins", async () => {
  const { workflow, version, skill, preview, context } = await pinCatalog();
  const job = await call(await connect(), "working_dossier_job", context);
  expect(job).toMatchObject({
    workflow: {
      id: workflow.id,
      versionId: version.id,
      goal: "Prepare catalog notices",
    },
    dossier: { revision: 0, content: { interfaces: {} } },
    pins: [
      {
        skillId: skill.id,
        name: "describe-inventory",
        hash: preview.hash,
        inventory: [
          {
            path: "SKILL.md",
            hash: createHash("sha256").update(catalogInstruction).digest("hex"),
          },
        ],
      },
    ],
    schema: {
      required: expect.arrayContaining(["revision", "pinsHash", "editId"]),
    },
    instructions: expect.stringContaining(
      "A single-Skill workflow can have zero cross-Skill interfaces",
    ),
  });
  expect(job.reviewUrl).toContain(service.baseUrl);
  const expert = await connect(["expert"]);
  const names = (await expert.listTools()).tools.map(({ name }) => name);
  expect(names.filter((name) => name.includes("working_dossier"))).toEqual([]);
});

it("saves an Engineer-directed successor on the server and keeps the source pin explicit", async () => {
  const { base, context, skill, preview } = await pinCatalog();
  const client = await connect();
  const edit = {
    ...context,
    skillId: skill.id,
    baseHash: preview.hash,
    changes: [{ path: "references/check.md", content: "Check the report.\n" }],
  };
  const candidate = await call(client, "edit_skill_files", edit);
  const saved = await call(client, "edit_skill_files", { ...edit, save: true });
  expect(saved.version.hash).toBe(candidate.preview.hash);
  expect((await request(base)).pins[0].hash).toBe(preview.hash);
  expect(
    saved.version.inventory.some(
      (f: { path: string }) => f.path === "references/check.md",
    ),
  ).toBe(true);
});

it("uses exact pinned bytes for matching, modified, missing, and empty Skill files", async () => {
  const longPath = `references/${"x".repeat(251)}.txt`;
  const bundled = {
    "references/record.txt": "An inventory entry has a stable catalog ID.\n",
    "references/examples.dat": Buffer.from("catalog\0".repeat(155_000)),
    "references/empty.bin": "",
    [longPath]: "A note with a long file name.\n",
  };
  const { skill, context } = await pinCatalog(bundled);
  const client = await connect();
  const job = await call(client, "working_dossier_job", context);
  const localSourceRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "badger-local-catalog-"),
  );
  folders.push(localSourceRoot);
  const skillFolder = path.join(localSourceRoot, "describe-inventory");
  await fs.mkdir(path.join(skillFolder, "references"), { recursive: true });
  await fs.writeFile(path.join(skillFolder, "SKILL.md"), catalogInstruction);
  await fs.writeFile(
    path.join(skillFolder, "references/record.txt"),
    "A local edit.\n",
  );
  if (process.platform !== "win32") {
    const outside = path.join(localSourceRoot, "outside.txt");
    await fs.writeFile(outside, bundled[longPath]);
    await fs.symlink(outside, path.join(skillFolder, longPath));
  }
  const coordinates = { ...context, pinsHash: job.dossier.pinsHash };
  const expected: Record<string, string | Buffer> = {
    "SKILL.md": catalogInstruction,
    ...bundled,
  };
  for (const [sourceOptions, local] of [
    [{ localSourceRoot }, true],
    [{ localSkillRoots: { [skill.id]: skillFolder } }, true],
    [{}, false],
  ] as const) {
    const sources = await call(client, "working_dossier_sources", {
      ...coordinates,
      ...sourceOptions,
    });
    folders.push(sources.folder);
    expect(sources.pinsHash).toBe(coordinates.pinsHash);
    expect(sources.files).toHaveLength(Object.keys(expected).length);
    if (process.platform !== "win32")
      expect((await fs.stat(sources.folder)).mode & 0o777).toBe(0o700);
    for (const file of sources.files) {
      expect(file.skillId).toBe(skill.id);
      expect(file.source).toBe(
        local && file.path === "SKILL.md" ? "local" : "badger",
      );
      expect(
        (await fs.readFile(file.localPath)).equals(
          Buffer.from(expected[file.path]),
        ),
        file.path,
      ).toBe(true);
    }
  }
});

it("resumes pinned source retrieval after the token's request limit resets", async () => {
  const content = Buffer.alloc(1024 * 1024 + 1, "r");
  const { skill, context } = await pinCatalog({
    "references/bulk.dat": content,
  });
  const localCopy = await fs.mkdtemp(
    path.join(os.tmpdir(), "badger-catalog-resume-"),
  );
  folders.push(localCopy);
  const entry = path.join(localCopy, "SKILL.md");
  await fs.writeFile(entry, catalogInstruction);
  const client = await connect();
  const job = await call(client, "working_dossier_job", context);
  const args = {
    ...context,
    pinsHash: job.dossier.pinsHash,
    localSkillRoots: { [skill.id]: localCopy },
  };
  for (let count = 0; count < 56; count++) await call(client, "whoami");
  const limited = await client.callTool({
    name: "working_dossier_sources",
    arguments: args,
  });
  expect(limited.isError).toBe(true);
  expect(JSON.stringify(limited.content)).toContain(
    "Retry the same source request to resume",
  );

  await fs.rm(entry);
  service.clock.advance(60_000);
  const sources = await call(client, "working_dossier_sources", args);
  folders.push(sources.folder);
  expect(sources.files).toContainEqual(
    expect.objectContaining({ path: "SKILL.md", source: "local" }),
  );
  const remote = sources.files.find(
    ({ path }: { path: string }) => path === "references/bulk.dat",
  );
  expect((await fs.readFile(remote.localPath)).equals(content)).toBe(true);
});

it("saves a partial dossier from the MCP, replays its edit, and refuses a stale change", async () => {
  const { skill, preview, context, base } = await pinCatalog();
  const client = await connect();
  const job = await call(client, "working_dossier_job", context);
  const { pinsHash, revision } = job.dossier;
  const sources = await call(client, "working_dossier_sources", {
    ...context,
    pinsHash,
  });
  folders.push(sources.folder);
  const fieldId = `skill/${skill.id}/inputs`;
  const fields = {
    [fieldId]: {
      state: "source",
      value: "One catalog row",
      evidence: [
        {
          skillId: skill.id,
          hash: preview.hash,
          path: "SKILL.md",
          fileHash: job.pins[0].inventory[0].hash,
          startLine: 5,
          endLine: 5,
        },
      ],
    },
  };
  const edit = { revision, pinsHash, editId: "describe-input", fields };
  await fs.writeFile(
    path.join(sources.folder, "edit.json"),
    JSON.stringify(edit),
  );
  const anotherClient = await connect();
  const foreignFolder = await anotherClient.callTool({
    name: "save_working_dossier",
    arguments: { ...context, folder: sources.folder },
  });
  expect(foreignFolder.isError).toBe(true);
  expect(JSON.stringify(foreignFolder.content)).toContain(
    "this MCP connection",
  );
  const saved = await call(client, "save_working_dossier", {
    ...context,
    folder: sources.folder,
  });
  expect(saved).toMatchObject({
    revision: 1,
    savedRevision: 1,
    pinsHash,
    reviewUrl: job.reviewUrl,
  });

  const dashboardEdit = {
    revision: 1,
    pinsHash,
    editId: "identify-role",
    fields: {
      "workflow/workflow/roles": {
        state: "missing",
        reason: "Which team prepares notices?",
      },
    },
  };
  await request(`${base}/working-dossier`, "PATCH", dashboardEdit);
  const replay = await call(client, "save_working_dossier", {
    ...context,
    edit,
  });
  expect(replay).toMatchObject({
    savedRevision: saved.savedRevision,
    pinsHash,
    revision: 2,
    reviewUrl: saved.reviewUrl,
  });
  expect(replay.readiness.flatMap((topic: any) => topic.blockers)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        message: expect.stringContaining("Which team prepares notices?"),
      }),
    ]),
  );
  const stale = await client.callTool({
    name: "save_working_dossier",
    arguments: { ...context, edit: { ...edit, editId: "stale-edit" } },
  });
  expect(stale.isError).toBe(true);
  expect(JSON.stringify(stale.content)).toContain("currentRevision: 2");
  const reopened = await call(anotherClient, "working_dossier_job", context);
  expect(reopened.dossier).toMatchObject({
    revision: 2,
    content: { fields: { ...fields, ...dashboardEdit.fields } },
  });
  const { readiness } = await call(client, "readiness", context);
  expect(
    readiness.find(({ topic }: { topic: string }) => topic === "scope")
      .blockers,
  ).toContainEqual({
    id: "workflow/workflow/roles",
    message: expect.stringContaining("Which team prepares notices?"),
  });
});

it("renews a session's exclusive claim and hands saved questions back on disconnect", async () => {
  service = await startTestService({ mode: "local" });
  const { group } = await request("/groups", "POST", { name: "Sessions" });
  const { workflow, version } = await request("/workflows", "POST", {
    groupId: group.id,
    name: "session-questions",
    goal: "Iterate on questions",
    intent: "new-skill",
    locale: "en",
  });
  const base = `/workflows/${workflow.id}/versions/${version.id}`;
  const { round } = await request(`${base}/questionnaire/rounds`, "POST", {
    title: "Discovery",
  });
  const { job } = await request(`${base}/drafting-jobs`, "POST", {
    kind: "draft-questions",
    roundId: round.id,
    confirmed: true,
  });
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const client = await connect();
  const context = {
    workflowId: workflow.id,
    versionId: version.id,
    jobId: job.id,
  };
  const claimed = await call(client, "claim_job", {
    ...context,
    revision: job.revision,
  });
  folders.push(claimed.folder);
  const result = {
    questions: [
      {
        text: "Which sample is used?",
        topic: "scope",
        targets: [{ kind: "workflow", id: workflow.id }],
        rationale: "Define the inputs.",
        evidence: [],
        assignees: [{ kind: "role", role: "Field expert" }],
        priority: 90,
      },
    ],
  };
  await fs.writeFile(
    path.join(claimed.folder, "result.json"),
    JSON.stringify(result),
  );
  const saved = await call(client, "submit_job", {
    ...context,
    folder: claimed.folder,
  });
  const other = await connect();
  const refused = await other.callTool({
    name: "submit_job",
    arguments: { ...context, folder: claimed.folder },
  });
  expect(refused.isError).toBe(true);
  expect(JSON.stringify(refused.content)).toContain("another MCP session");
  const busy = await other.callTool({
    name: "claim_job",
    arguments: { ...context, revision: saved.job.revision },
  });
  expect(busy.isError).toBe(true);
  service.clock.advance(25 * 60_000);
  await call(client, "list_jobs", {
    workflowId: workflow.id,
    versionId: version.id,
  });
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  const renewed = await request(`${base}/drafting-jobs/${job.id}`);
  expect(new Date(renewed.job.lease.until).getTime()).toBeGreaterThan(
    new Date(claimed.leaseUntil).getTime(),
  );
  service.clock.advance(10 * 60_000);
  expect((await request(`${base}/drafting-jobs/${job.id}`)).job.status).toBe(
    "claimed",
  );
  await client.close();
  await expect
    .poll(
      async () => (await request(`${base}/drafting-jobs/${job.id}`)).job.status,
    )
    .toBe("submitted");
  const released = await request(`${base}/drafting-jobs/${job.id}`);
  expect(released.job).toMatchObject({ result, lease: null });
  const next = await call(other, "claim_job", {
    ...context,
    revision: released.job.revision,
  });
  folders.push(next.folder);
  expect(
    JSON.parse(
      await fs.readFile(path.join(next.folder, "result.json"), "utf8"),
    ),
  ).toEqual(result);
  service.clock.advance(30 * 60_000);
  const expired = await request(`${base}/drafting-jobs/${job.id}`);
  expect(expired.job).toMatchObject({ status: "submitted", lease: null });
  const updated = {
    questions: [{ ...result.questions[0], text: "A later dashboard edit" }],
  };
  const edited = await request(
    `${base}/drafting-jobs/${job.id}/review`,
    "POST",
    {
      revision: expired.job.revision,
      result: updated,
    },
  );
  const fresh = await call(other, "claim_job", {
    ...context,
    revision: edited.job.revision,
  });
  folders.push(fresh.folder);
  expect(fresh.folder).not.toBe(next.folder);
  expect(
    JSON.parse(
      await fs.readFile(path.join(fresh.folder, "result.json"), "utf8"),
    ),
  ).toEqual(updated);
  for (const name of ["submit_job", "finish_job", "release_job"]) {
    const stale = await other.callTool({
      name,
      arguments: { ...context, folder: next.folder },
    });
    expect(stale.isError).toBe(true);
  }
  expect(
    (await request(`${base}/drafting-jobs/${job.id}`)).job.review.result,
  ).toEqual(updated);
});

it("uploads a scripted Skill without declarations and drafts effects from the hash-verified local Source study files", async () => {
  service = await startTestService({ mode: "local" });
  const { group } = await request("/groups", "POST", { name: "Research" });
  const { workflow, version } = await request("/workflows", "POST", {
    groupId: group.id,
    name: "script-study",
    goal: "Study a script locally",
    intent: "new-skill",
    locale: "en",
  });
  const { skill } = await request("/skills", "POST", {
    groupId: group.id,
    name: "example",
  });
  const folder = await fs.mkdtemp(
    path.join(os.tmpdir(), "badger-mcp-effects-"),
  );
  folders.push(folder);
  await fs.mkdir(path.join(folder, "scripts"));
  await fs.writeFile(
    path.join(folder, "SKILL.md"),
    "---\nname: example\ndescription: Example script\n---\nRead scripts/run.sh.\n",
  );
  const script = "printf example > output.txt\n";
  await fs.writeFile(path.join(folder, "scripts/run.sh"), script);
  const client = await connect(["engineer"], "auto");
  const tools = (await client.listTools()).tools;
  expect(
    tools.find((tool) => tool.name === "upload_skill_version")!.inputSchema
      .properties,
  ).not.toHaveProperty("scripts");
  const { preview } = await call(client, "upload_skill_version", {
    skillId: skill.id,
    folder,
  });
  await call(client, "upload_skill_version", {
    skillId: skill.id,
    folder,
    confirmed: true,
    expectedHash: preview.hash,
  });
  const base = `/workflows/${workflow.id}/versions/${version.id}`;
  const pin = { skillId: skill.id, hash: preview.hash };
  await request(`${base}/pins`, "POST", pin);
  const { job } = await request(`${base}/drafting-jobs`, "POST", {
    kind: "source-study",
    skillId: skill.id,
    confirmed: true,
  });
  const context = {
    workflowId: workflow.id,
    versionId: version.id,
    jobId: job.id,
  };
  const claim = await call(client, "claim_job", {
    ...context,
    revision: job.revision,
  });
  folders.push(claim.folder);
  const bundle = JSON.parse(
    await fs.readFile(path.join(claim.folder, "context.json"), "utf8"),
  );
  expect(
    bundle.scriptEffectContract.labels.map(
      (label: { value: string }) => label.value,
    ),
  ).toEqual([
    "none",
    "local-writes",
    "network",
    "scheduler-submission",
    "installs",
  ]);
  expect(claim.message).toMatch(/instructions.md/u);
  const instructions = await fs.readFile(
    path.join(claim.folder, "instructions.md"),
    "utf8",
  );
  expect(instructions).toContain("scriptEffectContract");
  expect(instructions).toContain("Do not generate interfaces between Skills");
  expect(instructions).toContain("This job is already claimed");
  expect(claim.instructionsFile).toBe(
    path.join(claim.folder, "instructions.md"),
  );
  expect(
    await fs.readFile(
      path.join(
        claim.folder,
        "skills",
        skill.id,
        preview.hash,
        "scripts/run.sh",
      ),
      "utf8",
    ),
  ).toBe(script);
  const suggestion = {
    ...pin,
    path: "scripts/run.sh",
    effects: ["local-writes"],
    rationale: "Creates output.txt.",
    evidence: [
      {
        ...pin,
        path: "scripts/run.sh",
        fileHash: createHash("sha256").update(script).digest("hex"),
        startLine: 1,
        endLine: 1,
      },
    ],
    conditionalBehavior: "",
    uncertainty: null,
  };
  await fs.writeFile(
    path.join(claim.folder, "result.json"),
    JSON.stringify({ facts: [], interfaces: [], scriptEffects: [suggestion] }),
  );
  const submitted = await call(client, "submit_job", {
    ...context,
    folder: claim.folder,
  });
  expect(submitted).toMatchObject({
    requiresPerson: false,
    assessment: { state: "ready-for-handoff", revision: expect.any(Number) },
    job: { status: "claimed", result: { scriptEffects: [suggestion] } },
  });
  const revisedResult = {
    facts: [],
    interfaces: [],
    scriptEffects: [
      { ...suggestion, rationale: "Follow-up: creates output.txt locally." },
    ],
  };
  await fs.writeFile(
    path.join(claim.folder, "result.json"),
    JSON.stringify(revisedResult),
  );
  const revised = await call(client, "submit_job", {
    ...context,
    folder: claim.folder,
  });
  expect(revised).toMatchObject({
    requiresPerson: false,
    savedDraft: {
      resultHash: canonicalHash(revisedResult),
      submittedResultHash: canonicalHash(revisedResult),
      resultPath: "job.review.result",
      claimRetained: true,
      legacySubmission: false,
    },
    job: {
      status: "claimed",
      result: submitted.job.result,
      review: { result: revisedResult },
    },
  });
  const listed = await call(client, "list_jobs", {
    workflowId: workflow.id,
    versionId: version.id,
  });
  expect(
    listed.jobs.find((entry: { id: string }) => entry.id === job.id),
  ).toMatchObject({
    currentResultHash: canonicalHash(revisedResult),
    currentResultPath: "review.result",
  });
  const status = await call(client, "job_assessment", context);
  expect(status.assessment.resultHash).toBe(revised.job.currentResultHash);
  const waited = await call(client, "job_assessment", {
    ...context,
    since: status.assessment.assessmentHash,
    waitSeconds: 0,
  });
  expect(waited.changed).toBe(false);
  const finished = await call(client, "finish_job", {
    ...context,
    folder: claim.folder,
  });
  expect(finished).toMatchObject({
    requiresPerson: true,
    job: { status: "submitted", lease: null },
  });
  for (const name of ["suggestion_review_context", "save_suggestion_review"]) {
    expect(tools.map((tool) => tool.name)).not.toContain(name);
    const response = await client.callTool({
      name,
      arguments: {
        ...context,
        revision: submitted.job.revision,
        result: submitted.job.result,
      },
    });
    expect(response.isError).toBe(true);
  }
  expect(await request(`${base}/drafting-jobs/${job.id}`)).toMatchObject({
    job: { status: "submitted", review: { result: revisedResult } },
  });
  const reclaimed = await call(client, "claim_job", {
    ...context,
    revision: finished.job.revision,
  });
  folders.push(reclaimed.folder);
  expect(reclaimed.hasPreviousSuggestions).toBe(true);
  expect(
    JSON.parse(
      await fs.readFile(path.join(reclaimed.folder, "result.json"), "utf8"),
    ),
  ).toEqual(revisedResult);
  const oldSession = await client.callTool({
    name: "submit_job",
    arguments: { ...context, folder: claim.folder },
  });
  expect(oldSession.isError).toBe(true);
  await call(client, "release_job", { ...context, folder: reclaimed.folder });
  const panel = await request(
    `/skills/${skill.id}/versions/${preview.hash}/effects`,
  );
  expect(panel.review).toBeNull();
  expect(panel.findings[0].code).toBe("SCRIPT_EFFECTS_PENDING");
  expect(tools.map((tool) => tool.name)).not.toContain(
    "confirm_script_effects",
  );
  const scope = { workflowId: workflow.id, versionId: version.id };
  const overview = await call(client, "skill_effect_reviews", scope);
  expect(overview.skills).toContainEqual(
    expect.objectContaining({ ...pin, status: "not-reviewed", scriptCount: 1 }),
  );
  const detail = await call(client, "skill_effect_reviews", {
    ...scope,
    ...pin,
  });
  expect(detail.skills[0].pending).toEqual([
    { path: "scripts/run.sh", question: null },
  ]);
  const recommendation = {
    ...scope,
    ...pin,
    revision: 0,
    note: "Declare the local write seen in the script.",
    changes: [{ ...suggestion, uncertaintyAnswer: "" }],
  };
  const proposed = await call(
    client,
    "edit_skill_effect_review",
    recommendation,
  );
  expect(proposed.changes[0].after.rationale).toBe(suggestion.rationale);
  expect(proposed.pending).toEqual([]);
  const saved = await call(client, "edit_skill_effect_review", {
    ...recommendation,
    save: true,
    previewHash: proposed.previewHash,
    instruction: "Apply the proposed declaration.",
  });
  const { handoffs } = await call(client, "handoff_skill_effect_reviews", {
    ...scope,
    selection: [{ ...pin, revision: saved.revision }],
  });
  expect(handoffs).toEqual([
    expect.objectContaining({
      ownUpload: true,
      count: 1,
      url: expect.stringContaining("/skill-effect-reviews/"),
    }),
  ]);
  expect(
    (await call(client, "skill_effect_reviews", scope)).skills[0].status,
  ).toBe("ready");
  const restricted = await connect(["expert"]);
  expect(
    (await restricted.listTools()).tools.map((entry) => entry.name),
  ).not.toContain("edit_skill_effect_review");
});

it("offers the engineer profile and hands a claimed job's context and exact pinned files to a private local folder", async () => {
  service = await startTestService({ mode: "local" });
  const { group } = await request("/groups", "POST", { name: "Research" });
  const { workflow, version } = await request("/workflows", "POST", {
    groupId: group.id,
    name: "engineer-work",
    goal: "Draft questions",
    intent: "new-skill",
    locale: "en",
  });
  const context = { workflowId: workflow.id, versionId: version.id };
  const base = `/workflows/${workflow.id}/versions/${version.id}`;
  const { skill } = await request("/skills", "POST", {
    groupId: group.id,
    name: "storage",
  });
  const skillText =
    "---\nname: storage\ndescription: Storage guidance.\n---\n\n# Storage\nKeep samples cold.\n";
  const upload = {
    files: [
      { path: "SKILL.md", content: Buffer.from(skillText).toString("base64") },
    ],
    scripts: {},
  };
  const { preview } = await request(
    `/skills/${skill.id}/upload-preview`,
    "POST",
    upload,
  );
  await request(`/skills/${skill.id}/versions`, "POST", {
    ...upload,
    confirmed: true,
    expectedHash: preview.hash,
  });
  await request(`${base}/pins`, "POST", {
    skillId: skill.id,
    hash: preview.hash,
    purpose: "source",
  });
  const { round } = await request(`${base}/questionnaire/rounds`, "POST", {
    title: "Storage",
  });
  const { job } = await request(`${base}/drafting-jobs`, "POST", {
    kind: "draft-questions",
    roundId: round.id,
    confirmed: true,
  });
  const client = await connect();
  const inventory = (await client.listTools()).tools;
  expect(
    inventory.find((entry) => entry.name === "respond_to_finding")?.inputSchema
      .properties?.action,
  ).toMatchObject({
    enum: expect.arrayContaining(["revise-lane", "implement", "verify"]),
  });
  expect(inventory.map((t) => t.name)).toEqual(
    expect.arrayContaining([
      "whoami",
      "inbox",
      "list_jobs",
      "claim_job",
      "submit_job",
      "finish_job",
      "release_job",
      "questionnaire",
      "ledger",
      "readiness",
    ]),
  );
  expect((await client.listTools()).tools.map((t) => t.name)).not.toContain(
    "accept_job",
  );
  expect((await call(client, "list_jobs", context)).jobs).toEqual([
    expect.objectContaining({ id: job.id }),
  ]);
  const claimed = await call(client, "claim_job", {
    ...context,
    jobId: job.id,
    revision: job.revision,
  });
  folders.push(claimed.folder);
  expect(claimed).toMatchObject({
    kind: "draft-questions",
    roundId: round.id,
    parentQuestionId: null,
  });
  expect(
    JSON.parse(
      await fs.readFile(path.join(claimed.folder, "job.json"), "utf8"),
    ),
  ).toMatchObject({ id: job.id, kind: "draft-questions", roundId: round.id });
  if (process.platform !== "win32")
    expect((await fs.stat(claimed.folder)).mode & 0o777).toBe(0o700);
  const bundle = JSON.parse(
    await fs.readFile(path.join(claimed.folder, "context.json"), "utf8"),
  );
  expect(bundle.pins).toEqual([
    expect.objectContaining({ hash: preview.hash }),
  ]);
  expect(
    await fs.readFile(
      path.join(claimed.folder, "skills", skill.id, preview.hash, "SKILL.md"),
      "utf8",
    ),
  ).toBe(skillText);
  await fs.writeFile(
    path.join(claimed.folder, "result.json"),
    JSON.stringify({ questions: [] }),
  );
  expect(
    (
      await client.callTool({
        name: "submit_job",
        arguments: { ...context, jobId: job.id, folder: claimed.folder },
      })
    ).isError,
  ).toBe(true);
  const released = await call(client, "release_job", {
    ...context,
    jobId: job.id,
    folder: claimed.folder,
  });
  expect(released.job.status).toBe("queued");
  const next = await call(client, "claim_job", {
    ...context,
    jobId: job.id,
    revision: released.job.revision,
  });
  folders.push(next.folder);
  const result = {
    questions: [
      {
        text: "Which sample is used?",
        topic: "scope",
        targets: [{ kind: "workflow", id: workflow.id }],
        rationale: "Define the inputs.",
        evidence: [],
        assignees: [{ kind: "role", role: "Field expert" }],
        priority: 90,
      },
    ],
  };
  const resultFile = path.join(next.folder, "result.json");
  const sourceFile = path.join(next.folder, "suggestion.json");
  await fs.writeFile(sourceFile, JSON.stringify(result));
  await fs.symlink(sourceFile, resultFile);
  expect(
    (
      await client.callTool({
        name: "submit_job",
        arguments: { ...context, jobId: job.id, folder: next.folder },
      })
    ).isError,
  ).toBe(true);
  await fs.unlink(resultFile);
  await fs.writeFile(resultFile, JSON.stringify(result));
  const submitted = await call(client, "submit_job", {
    ...context,
    jobId: job.id,
    folder: next.folder,
  });
  expect(submitted.job.status).toBe("claimed");
  expect(submitted).toMatchObject({
    requiresPerson: false,
    dashboardUrl: `${service.baseUrl}/questionnaire?workflow=${workflow.id}&version=${version.id}&panel=suggestions`,
  });
  await call(client, "finish_job", {
    ...context,
    jobId: job.id,
    folder: next.folder,
  });
  const dashboard = await call(client, "open_dashboard", {
    ...context,
    action: "review_suggestions",
  });
  expect(dashboard).toMatchObject({
    requiresPerson: true,
    url: submitted.dashboardUrl,
  });
  const suggestions = await request(`${base}/questionnaire`);
  expect(suggestions.suggestions).toEqual([
    expect.objectContaining({ id: job.id, result }),
  ]);
  expect(suggestions.questions).toEqual([]);
  expect((await call(client, "questionnaire", context)).questions).toEqual([]);
  expect(await call(client, "ledger", context)).toHaveProperty("handoff");
  expect(await call(client, "readiness", context)).toHaveProperty("readiness");
  const { job: studyJob } = await request(`${base}/drafting-jobs`, "POST", {
    kind: "source-study",
    skillId: skill.id,
    confirmed: true,
  });
  const studyClaim = await call(client, "claim_job", {
    ...context,
    jobId: studyJob.id,
    revision: studyJob.revision,
  });
  folders.push(studyClaim.folder);
  expect(studyClaim).toMatchObject({
    kind: "source-study",
    skillId: skill.id,
    roundId: null,
  });
  const studyResult = {
    facts: [
      {
        statement: "Samples must be kept cold.",
        evidence: [
          {
            skillId: skill.id,
            hash: preview.hash,
            path: "SKILL.md",
            fileHash: createHash("sha256").update(skillText).digest("hex"),
            startLine: 7,
            endLine: 7,
          },
        ],
      },
    ],
    interfaces: [],
  };
  await fs.writeFile(
    path.join(studyClaim.folder, "result.json"),
    JSON.stringify(studyResult),
  );
  const studySubmission = await call(client, "submit_job", {
    ...context,
    jobId: studyJob.id,
    folder: studyClaim.folder,
  });
  expect(studySubmission).toMatchObject({
    requiresPerson: false,
    job: { status: "claimed", result: studyResult },
  });
  await call(client, "finish_job", {
    ...context,
    jobId: studyJob.id,
    folder: studyClaim.folder,
  });
  expect((await request(`${base}/source-study`)).facts).toEqual([]);
  await service.runSourceCheckJobs();
  async function confirm(gate: string) {
    const { preview } = await request(
      `${base}/gates/${gate}/preview`,
      "POST",
      {},
    );
    await request(`${base}/gates/${gate}/commit`, "POST", {
      confirmationHash: preview.confirmationHash,
      requestId: crypto.randomUUID(),
    });
  }
  await confirm("sources");
  const { record } = await request(`${base}/source-study/facts`, "POST", {
    statement: "Keep samples cold.",
    evidence: [
      {
        skillId: skill.id,
        hash: preview.hash,
        path: "SKILL.md",
        startLine: 7,
        endLine: 7,
        fileHash: createHash("sha256").update(skillText).digest("hex"),
      },
    ],
  });
  await confirm(`source-study/${skill.id}`);
  const { handoff } = await request(`${base}/questionnaire/ledger`);
  const topic = {
    summary: "Keep samples cold; no other behavior is needed.",
    factIds: [record.id],
  };
  const semantics = {
    nodes: [{ id: "store", order: 0, responsibility: topic }],
    topics: Object.fromEntries(
      handoff.readiness
        .filter((r: { topic: string }) => r.topic !== "scope")
        .map((r: { topic: string }) => [r.topic, topic]),
    ),
  };
  const { composition } = await request(
    `${base}/dossier/preview`,
    "POST",
    semantics,
  );
  await request(`${base}/dossier/compose`, "POST", {
    ...semantics,
    confirmationHash: composition.hash,
  });
  await confirm("dossier");
  const { job: planJob } = await request(`${base}/drafting-jobs`, "POST", {
    kind: "draft-plan",
    confirmed: true,
  });
  const planClaim = await call(client, "claim_job", {
    ...context,
    jobId: planJob.id,
    revision: planJob.revision,
  });
  folders.push(planClaim.folder);
  const planContext = JSON.parse(
    await fs.readFile(path.join(planClaim.folder, "context.json"), "utf8"),
  ) as { planning: { skeleton: FactoryPlan; input: { dossierHash: string } } };
  expect(planContext.planning.input.dossierHash).toBe(composition.hash);
  const plan = planContext.planning.skeleton;
  plan.workflow.customNodes[0]!.implementation.skill = "storage";
  await fs.writeFile(
    path.join(planClaim.folder, "result.json"),
    JSON.stringify({ plan }),
  );
  const submittedPlan = await call(client, "submit_job", {
    ...context,
    jobId: planJob.id,
    folder: planClaim.folder,
  });
  expect(submittedPlan.job.status).toBe("claimed");
  expect(submittedPlan).toMatchObject({
    requiresPerson: false,
    dashboardUrl: `${service.baseUrl}/workflows/${workflow.id}/versions/${version.id}#plan`,
  });
  expect((await request(`${base}/plan`)).versions).toEqual([]);
  plan.workflow.customNodes[0]!.label = "Store samples with reviewed handling";
  await fs.writeFile(
    path.join(planClaim.folder, "result.json"),
    JSON.stringify({ plan }),
  );
  await call(client, "submit_job", {
    ...context,
    jobId: planJob.id,
    folder: planClaim.folder,
  });
  const revisedPlan = await request(`${base}/drafting-jobs/${planJob.id}`);
  expect(revisedPlan.job).toMatchObject({
    status: "claimed",
    review: { result: { plan } },
  });
  await call(client, "finish_job", {
    ...context,
    jobId: planJob.id,
    folder: planClaim.folder,
  });
  const finishedPlan = await request(`${base}/drafting-jobs/${planJob.id}`);
  plan.workflow.customNodes[0]!.label = "Human-reviewed sample storage";
  const planDecision = { revision: finishedPlan.job.revision, plan };
  const acceptedPlan = await request(
    `${base}/drafting-jobs/${planJob.id}/accept-preview`,
    "POST",
    planDecision,
  );
  await request(`${base}/drafting-jobs/${planJob.id}/accept`, "POST", {
    ...planDecision,
    confirmed: true,
    confirmationHash: acceptedPlan.preview.confirmationHash,
    requestId: "accept-mcp-plan",
  });
  async function approve(gate: string) {
    const { preview } = await request(
      `${base}/gates/${gate}/preview`,
      "POST",
      {},
    );
    return request(`${base}/gates/${gate}/commit`, "POST", {
      confirmationHash: preview.confirmationHash,
      requestId: crypto.randomUUID(),
    });
  }
  await approve("plan");
  const proposal = await approve("proposal");
  await request(`${base}/proposal/initialize`, "POST", {
    proposalHash: proposal.confirmation.boundHashes.proposal,
    confirmed: true,
    requestId: "mcp-init",
  });
  await service.worker().runOnce();
  const before = await request(`${base}/package`);
  const generation = await approve("generation");
  await request(`${base}/package/generate`, "POST", {
    confirmed: true,
    confirmationHash: generation.confirmation.confirmationHash,
    stateHash: before.currentStateHash,
    requestId: "mcp-generate",
  });
  await service.worker().runOnce();
  const laneJobs = await request(`${base}/package/authoring-jobs`, "POST", {
    confirmed: true,
  });
  const lane = laneJobs.jobs[0];
  const laneClaim = await call(client, "claim_job", {
    ...context,
    jobId: lane.id,
    revision: lane.revision,
  });
  folders.push(laneClaim.folder);
  const laneContext = JSON.parse(
    await fs.readFile(path.join(laneClaim.folder, "context.json"), "utf8"),
  );
  expect(laneContext.authoring.handoff.lane).toBe("script");
  for (const file of laneContext.authoring.files)
    expect(
      await fs.readFile(path.join(laneClaim.folder, file.path), "utf8"),
    ).toBe(file.text);
  await fs.writeFile(
    path.join(laneClaim.folder, "result.json"),
    JSON.stringify({
      laneOutput: {
        lane: "script",
        status: "NEEDS_CONTEXT",
        semanticDossierHash: laneContext.authoring.plan.semanticDossierHash,
        summary: "Confirm the sample source.",
        claims: [],
        artifacts: [],
        action: {
          kind: "question",
          prompt: "What sample is used?",
          requirement: "/nodes/0/responsibility",
        },
      },
    }),
  );
  const submittedLane = await call(client, "submit_job", {
    ...context,
    jobId: lane.id,
    folder: laneClaim.folder,
  });
  expect(submittedLane).toMatchObject({
    requiresPerson: false,
    dashboardUrl: `${service.baseUrl}/workflows/${workflow.id}/versions/${version.id}#package`,
    job: { status: "claimed" },
  });
  expect(
    (await request(`${base}/package/authoring`)).readiness.records.script,
  ).toBeUndefined();

  const pausePoints = laneJobs.jobs.find(
    (job: { laneId: string }) => job.laneId === "pause-points",
  );
  const pauseClaim = await call(client, "claim_job", {
    ...context,
    jobId: pausePoints.id,
    revision: pausePoints.revision,
  });
  folders.push(pauseClaim.folder);
  await fs.writeFile(
    path.join(pauseClaim.folder, "result.json"),
    JSON.stringify({
      laneOutput: {
        lane: "pause-points",
        status: "BLOCKED",
        semanticDossierHash: laneContext.authoring.plan.semanticDossierHash,
        summary:
          "The schedule requires evidence before the report can advance.",
        action: {
          kind: "repair",
          prompt: "Reconcile the report evidence with the approved schedule.",
          requirement: "Confirm the exact report evidence.",
        },
        artifacts: [
          {
            path: "reference/decision-points.md",
            content: "# Decision Points",
          },
          { path: "reference/recovery.md", content: "# Recovery" },
        ],
      },
    }),
  );
  const invalidDraft = await client.callTool({
    name: "submit_job",
    arguments: { ...context, jobId: pausePoints.id, folder: pauseClaim.folder },
  });
  expect(invalidDraft.isError).toBe(true);
  expect(invalidDraft.content).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        text: expect.stringContaining(
          "authored content missing substantive section Classification: reference/decision-points.md",
        ),
      }),
      expect.objectContaining({
        text: expect.stringContaining(
          "authored content missing substantive section Drift Handling: reference/recovery.md",
        ),
      }),
    ]),
  );

  await request(`${base}/pins/${skill.id}`, "DELETE", { revision: 1 });
  const cancelled = await request(`${base}/drafting-jobs/${job.id}`);
  expect(cancelled.job.status).toBe("cancelled");
  const expertScoped = await connect(["expert"]);
  expect(
    (await expertScoped.listTools()).tools.map((t) => t.name),
  ).not.toContain("claim_job");
});

it("writes only the pinned Skills a claimed job's kind reads into its folder", async () => {
  service = await startTestService({ mode: "local" });
  const { group } = await request("/groups", "POST", { name: "Research" });
  const { workflow, version } = await request("/workflows", "POST", {
    groupId: group.id,
    name: "claim-folders",
    goal: "Study sources",
    intent: "new-skill",
    locale: "en",
  });
  const context = { workflowId: workflow.id, versionId: version.id };
  const base = `/workflows/${workflow.id}/versions/${version.id}`;
  const pins: { skillId: string; versionHash: string }[] = [];
  for (const name of ["storage", "transport"]) {
    const { skill } = await request("/skills", "POST", {
      groupId: group.id,
      name,
    });
    const text = `---\nname: ${name}\ndescription: ${name} guidance.\n---\n\n# ${name}\n`;
    const upload = {
      files: [
        { path: "SKILL.md", content: Buffer.from(text).toString("base64") },
      ],
      scripts: {},
    };
    const { preview } = await request(
      `/skills/${skill.id}/upload-preview`,
      "POST",
      upload,
    );
    await request(`/skills/${skill.id}/versions`, "POST", {
      ...upload,
      confirmed: true,
      expectedHash: preview.hash,
    });
    await request(`${base}/pins`, "POST", {
      skillId: skill.id,
      hash: preview.hash,
    });
    pins.push({ skillId: skill.id, versionHash: preview.hash });
  }
  await request("/bindings", "POST", {
    scopeType: "workflow",
    scopeId: workflow.id,
    email: "expert@example.com",
    role: "Field expert",
  });
  const { round } = await request(`${base}/questionnaire/rounds`, "POST", {
    title: "Storage",
  });
  const { question } = await request(
    `${base}/questionnaire/rounds/${round.id}/questions`,
    "POST",
    {
      text: "Which sample is used?",
      topic: "scope",
      targets: [{ kind: "workflow", id: workflow.id }],
      rationale: "Define the inputs.",
      evidence: [],
      assignees: [{ kind: "role", role: "Field expert" }],
      priority: 90,
    },
  );
  const client = await connect();
  const bySkill = (a: { skillId: string }, b: { skillId: string }) =>
    a.skillId.localeCompare(b.skillId);
  for (const [target, expected] of [
    [{ kind: "source-study", skillId: pins[1]!.skillId }, [pins[1]!]],
    [{ kind: "draft-questions", roundId: round.id }, pins],
    [{ kind: "translate-question", questionId: question.id, locale: "fr" }, []],
  ] as const) {
    const { job } = await request(`${base}/drafting-jobs`, "POST", {
      ...target,
      confirmed: true,
    });
    const claimed = await call(client, "claim_job", {
      ...context,
      jobId: job.id,
      revision: job.revision,
    });
    folders.push(claimed.folder);
    expect([...claimed.skills].sort(bySkill)).toEqual(
      [...expected].sort(bySkill),
    );
    const entries = await fs.readdir(claimed.folder);
    expect(entries.sort()).toEqual(
      [
        "claim.json",
        "context.json",
        "instructions.md",
        "job.json",
        "output-schema.json",
        ...(expected.length ? ["skills"] : []),
      ].sort(),
    );
    if (expected.length)
      expect(
        (await fs.readdir(path.join(claimed.folder, "skills"))).sort(),
      ).toEqual(expected.map((pin) => pin.skillId).sort());
    expect(
      JSON.parse(
        await fs.readFile(path.join(claimed.folder, "context.json"), "utf8"),
      ).pins,
    ).toHaveLength(2);
  }
});

it("refuses a claimed Skill path with a .git component in any letter case before writing anything, and releases the job", async () => {
  // Uploads refuse these paths now; a version stored earlier may hold them.
  const versionHash = "a".repeat(64);
  const sha256 = (text: string) =>
    createHash("sha256").update(text).digest("hex");
  let served: string[] = [];
  const releases: unknown[] = [];
  const stub = http.createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const send = (value: unknown) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
    };
    if (request.url === "/api/v1/me/mcp")
      return send({ capabilities: { compose: true }, profiles: [] });
    if (request.url?.endsWith("/release")) {
      releases.push(JSON.parse(body));
      return send({
        job: { id: "job", kind: "source-study", status: "queued", revision: 2 },
      });
    }
    const files = served.map((file) => ({
      path: file,
      text: file === "SKILL.md" ? "# Unsafe\n" : "[core]\n\tfsmonitor = x\n",
    }));
    const contextBundle = {
      pins: [
        {
          skillId: "skill",
          hash: versionHash,
          inventory: files.map((f) => ({ path: f.path, hash: sha256(f.text) })),
        },
      ],
    };
    send({
      instructions: "Study the source.",
      job: {
        id: "job",
        kind: "source-study",
        roundId: null,
        skillId: "skill",
        questionId: null,
        locale: null,
        parentQuestionId: null,
        revision: 2,
        status: "claimed",
        contextHash: canonicalHash(contextBundle),
        outputSchema: {},
        lease: { id: "lease", until: "2026-10-30T00:30:00.000Z" },
      },
      contextBundle,
      skills: [{ skillId: "skill", versionHash }],
      files: files.map((f) => ({
        skillId: "skill",
        versionHash,
        path: f.path,
        hash: sha256(f.text),
        contentBase64: Buffer.from(f.text).toString("base64"),
      })),
    });
  });
  await new Promise<void>((resolve) => stub.listen(0, "127.0.0.1", resolve));
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "badger-claims-"));
  folders.push(temporary);
  const variables = ["TMPDIR", "TMP", "TEMP"] as const;
  const previous = variables.map((name) => process.env[name]);
  for (const name of variables) process.env[name] = temporary;
  try {
    const { port } = stub.address() as { port: number };
    const server = createEngineerMcp({
      url: `http://127.0.0.1:${port}`,
      token: "secret-token",
      agentHost: "Engineer Agent",
    });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(b);
    const client = new Client({ name: "Engineer Agent", version: "1" });
    clients.push(client);
    await client.connect(a);
    const unsafe = [
      ".git/config",
      "notes/.GIT/HEAD",
      "docs/.Git",
      "tools/.git./config",
      "hfs/.g\u200cit/config",
    ];
    for (const file of unsafe) {
      served = ["SKILL.md", file];
      const refused = await client.callTool({
        name: "claim_job",
        arguments: {
          workflowId: "workflow",
          versionId: "version",
          jobId: "job",
          revision: 1,
        },
      });
      expect(refused.isError, file).toBe(true);
      expect(JSON.stringify(refused.content)).toContain(
        "refuses to write Git metadata",
      );
    }
    expect(releases).toEqual(
      unsafe.map(() => ({
        leaseId: "lease",
        contextHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      })),
    );
    expect(await fs.readdir(temporary)).toEqual([]);
  } finally {
    stub.close();
    variables.forEach((name, index) => {
      if (previous[index] === undefined) delete process.env[name];
      else process.env[name] = previous[index];
    });
  }
});

it("reads worker evaluation history and readiness through the Engineer profile while refusing an unscoped token", async () => {
  service = await startTestService({ mode: "local" });
  const { group } = await request("/groups", "POST", { name: "Evaluations" });
  const { workflow, version } = await request("/workflows", "POST", {
    groupId: group.id,
    name: "evaluation-status",
    goal: "Read evaluation history.",
    intent: "new-skill",
    locale: "en",
  });
  const client = await connect();
  const tools = await client.listTools();
  expect(
    tools.tools.find((tool) => tool.name === "evaluation_status")?.annotations
      ?.readOnlyHint,
  ).toBe(true);
  const result = await call(client, "evaluation_status", {
    workflowId: workflow.id,
    versionId: version.id,
  });
  expect(result).toMatchObject({
    currentPackageHash: null,
    reports: [],
    jobs: [],
    passingReportId: null,
  });
  expect(result.dashboard).toContain(
    `/evaluations?workflow=${workflow.id}&version=${version.id}`,
  );
  const restricted = await connect(["expert"]);
  expect(
    (await restricted.listTools()).tools.map((tool) => tool.name),
  ).not.toContain("evaluation_status");
  expect(
    (
      await restricted.callTool({
        name: "evaluation_status",
        arguments: { workflowId: workflow.id, versionId: version.id },
      })
    ).isError,
  ).toBe(true);
});
