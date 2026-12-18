import { hashAuthoringReviewVoterEvidence } from "@realityjunky/badger";
import { tokenRoles } from "./fixtures/token-roles.js";
import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { reportLaneOutput } from "./fixtures/authoring.js";
import { planningRequest } from "./fixtures/planning.js";
import {
  startTestService,
  type TestPerson,
  type TestService,
} from "../src/testing/index.js";

const admin: TestPerson = { subject: "admin", email: "admin@example.com" };
const engineer: TestPerson = {
  subject: "engineer",
  email: "engineer@example.com",
};
const owner: TestPerson = { subject: "owner", email: "owner@example.com" };
const expert: TestPerson = { subject: "expert", email: "expert@example.com" };
let service: TestService;
afterEach(async () => service?.close());

async function call(
  route: string,
  method = "GET",
  body?: unknown,
  as = engineer,
  status = 200,
) {
  const response = await service.request(`/api/v1${route}`, {
    as,
    method,
    headers: { origin: "http://localhost", "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const value = await response.json();
  expect(
    response.status,
    JSON.stringify(response.status === 500 ? service.logs.slice(-3) : value),
  ).toBe(status);
  return value;
}

async function setup() {
  service = await startTestService({
    environment: {
      BADGER_BOOTSTRAP_ADMINISTRATORS: admin.email,
      BADGER_ALLOWED_ORIGINS: "http://localhost",
    },
  });
  const { group } = await call(
    "/groups",
    "POST",
    { name: "Research" },
    admin,
    201,
  );
  const { workflow, version } = await call(
    "/workflows",
    "POST",
    {
      groupId: group.id,
      name: "report",
      goal: "Prepare a reviewed report.",
      intent: "new-skill",
      locale: "en",
    },
    admin,
    201,
  );
  for (const [person, role] of [
    [engineer, "Engineer"],
    [owner, "Workflow owner"],
    [expert, "Field expert"],
  ] as const)
    await call(
      "/bindings",
      "POST",
      {
        scopeType: "workflow",
        scopeId: workflow.id,
        email: person.email,
        role,
      },
      admin,
      201,
    );
  return {
    base: `/workflows/${workflow.id}/versions/${version.id}`,
    workflow,
    version,
    group,
  };
}

async function confirmedFact(base: string) {
  const root = `${base}/questionnaire`;
  const { person } = await call("/me", "GET", undefined, expert);
  const { person: author } = await call("/me");
  const { round } = await call(
    `${root}/rounds`,
    "POST",
    { title: "Report scope" },
    engineer,
    201,
  );
  const content = {
    text: "What does the report contain?",
    topic: "scope",
    targets: [{ kind: "workflow", id: "workflow" }],
    rationale: "Agree meaning.",
    evidence: [],
    assignees: [{ kind: "person", personId: person.id }],
    priority: 80,
  };
  const { question } = await call(
    `${root}/rounds/${round.id}/questions`,
    "POST",
    content,
    engineer,
    201,
  );
  const { preview } = await call(`${root}/rounds/${round.id}/publish-preview`);
  await call(`${root}/rounds/${round.id}/publish`, "POST", {
    confirmed: true,
    confirmationHash: preview.confirmationHash,
  });
  await call(
    `${root}/questions/${question.id}/answer`,
    "PUT",
    { revision: 0, questionRevision: 1, text: "A reviewed report." },
    expert,
  );
  await call(
    `${root}/questions/${question.id}/submit`,
    "POST",
    { revision: 1, questionRevision: 1 },
    expert,
  );
  const resolution = {
    revision: 1,
    kind: "confirmed",
    facts: [
      {
        text: "Return a reviewed report.",
        answers: [{ personId: person.id, revision: 2 }],
      },
    ],
  };
  const { preview: resolve } = await call(
    `${root}/questions/${question.id}/resolution-preview`,
    "POST",
    resolution,
  );
  await call(`${root}/questions/${question.id}/resolve`, "POST", {
    ...resolution,
    confirmed: true,
    confirmationHash: resolve.confirmationHash,
    requestId: "resolve-scope",
  });
  const { facts } = await call(root);
  const { preview: acknowledge } = await call(
    `${root}/facts/${facts[0].id}/acknowledgement-preview`,
    "POST",
    { decision: "acknowledged" },
    expert,
  );
  await call(
    `${root}/facts/${facts[0].id}/acknowledge`,
    "POST",
    {
      decision: "acknowledged",
      confirmed: true,
      confirmationHash: acknowledge.confirmationHash,
      requestId: "ack-scope",
    },
    expert,
  );
  return {
    factId: facts[0].id,
    expertId: person.id,
    engineerId: author.id,
    question,
    content,
  };
}

it("keeps one saved partial dossier across retries and refuses stale edits", async () => {
  const { base, group, version } = await setup();
  const { skill } = await call(
    "/skills",
    "POST",
    { groupId: group.id, name: "report-source" },
    admin,
    201,
  );
  const files = [
    {
      path: "SKILL.md",
      content: Buffer.from(
        "---\nname: report-source\ndescription: Report test\n---\n\nRead the report title.\n",
      ).toString("base64"),
    },
  ];
  const { preview } = await call(`/skills/${skill.id}/upload-preview`, "POST", {
    files,
  });
  await call(
    `/skills/${skill.id}/versions`,
    "POST",
    { files, confirmed: true, expectedHash: preview.hash },
    engineer,
    201,
  );
  await call(
    `${base}/pins`,
    "POST",
    { skillId: skill.id, hash: preview.hash },
    engineer,
    201,
  );
  await service.runSourceCheckJobs();
  const path = `${base}/working-dossier`;
  const first = await call(path);
  expect(first.available).toBe(true);
  expect(first.revision).toBe(0);
  expect(first.prompt.split("\n")[0]).toBe(
    "Study the pinned Skills for report version 0.1.0.",
  );
  const id = `skill/${skill.id}/inputs`;
  const edit = {
    editId: "first-source-edit",
    revision: first.revision,
    pinsHash: first.pinsHash,
    fields: {
      [id]: { state: "missing", reason: "Which title should be used?" },
    },
  };
  expect((await call(path, "PATCH", edit)).revision).toBe(1);
  const { label } = await call(base, "PATCH", {
    labelRevision: version.labelRevision,
    semanticVersion: "0.1.1",
  });
  const current = await call(path);
  expect(current.revision).toBe(1);
  expect(current.prompt.split("\n")[0]).toBe(
    "Study the pinned Skills for report version 0.1.1.",
  );
  expect(current.prompt).toContain("Omit both local path options by default.");
  expect(current.prompt).toContain(
    "Read the returned localPath for each file.",
  );
  expect((await call(`${path}/job`)).workflow).toMatchObject({
    number: version.number,
    versionId: version.id,
    versionLabel: "0.1.1",
  });
  expect(await call(path, "PATCH", edit)).toMatchObject({
    revision: 1,
    prompt: current.prompt,
  });
  await call(base, "PATCH", {
    labelRevision: label.labelRevision,
    semanticVersion: null,
  });
  const unlabelled = await call(path);
  expect(unlabelled.prompt.split("\n")[0]).toBe(
    "Study the pinned Skills for report version v1.",
  );
  await call(path, "PATCH", { ...edit, editId: "stale-edit" }, engineer, 409);
  await call(path, "PATCH", { ...edit, revision: 1 }, engineer, 409);
  await call(
    path,
    "PATCH",
    { ...edit, revision: 1, editId: "expert-edit" },
    expert,
    403,
  );
  const read = await call(path, "GET", undefined, expert);
  expect(
    read.projection.fields.find((field: { id: string }) => field.id === id),
  ).toMatchObject({
    blocker: "Which title should be used?",
  });
  const blocked = await call(
    `${base}/gates/dossier/preview`,
    "POST",
    {},
    owner,
    409,
  );
  expect(blocked.findings).toContainEqual(
    expect.objectContaining({
      message: expect.stringContaining("Which title should be used?"),
    }),
  );
});

async function mappedFixture() {
  const { base, group, workflow } = await setup();
  const { skill } = await call(
    "/skills",
    "POST",
    { groupId: group.id, name: "report-source" },
    admin,
    201,
  );
  const body =
    "---\nname: report-source\ndescription: Produce a reviewed report\n---\n\nRecord a report.\n";
  const files = [
    { path: "SKILL.md", content: Buffer.from(body).toString("base64") },
  ];
  const { preview: upload } = await call(
    `/skills/${skill.id}/upload-preview`,
    "POST",
    { files },
  );
  await call(
    `/skills/${skill.id}/versions`,
    "POST",
    { files, expectedHash: upload.hash, confirmed: true },
    engineer,
    201,
  );
  await call(
    base + "/pins",
    "POST",
    { skillId: skill.id, hash: upload.hash },
    engineer,
    201,
  );
  await service.runSourceCheckJobs();
  const source = await call(base + "/gates/sources/preview", "POST", {});
  await call(base + "/gates/sources/commit", "POST", {
    confirmationHash: source.preview.confirmationHash,
    requestId: "pins",
  });
  const map = await call(base + "/working-dossier");
  const evidence = [
    {
      skillId: skill.id,
      hash: upload.hash,
      path: "SKILL.md",
      fileHash: createHash("sha256").update(body).digest("hex"),
      startLine: 6,
      endLine: 6,
    },
  ];
  const fields = Object.fromEntries(
    [
      ...map.projection.fields
        .filter((f: { required: boolean }) => f.required)
        .map((f: { id: string }) => f.id),
      "node/report/responsibility",
      "node/report/inputs",
      "node/report/outputSchemas",
      "node/report/trigger",
    ].map((id) => [
      id,
      { state: "source", value: "Prepare a reviewed report.", evidence },
    ]),
  );
  const edit = {
    revision: map.revision,
    pinsHash: map.pinsHash,
    editId: "mapped",
    fields,
    nodes: {
      report: {
        label: "Report",
        skillId: skill.id,
        hash: upload.hash,
        order: 0,
        kind: "node",
      },
    },
    contract: {
      nodes: {
        report: {
          kind: "action",
          outputSchemas: ["report.v1"],
          guardrails: [],
        },
      },
      outputSchemas: [
        {
          id: "report.v1",
          description: "Report results",
          artifacts: [],
          evidence: [{ id: "summary", required: true }],
        },
      ],
    },
  };
  return { base, workflow, fields, edit, evidence };
}

const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");
const checker = {
  path: "implementation/report.mjs",
  content: [
    'export function example() { return { input: { summary: "Reviewed sample" } }; }',
    "export function check({ summary }) {",
    '  return { evidence: { summary }, verification: { kind: "automated-check", role: "report-check", status: "passed",',
    '    evidence: { summary, outputHash: "a".repeat(64), durationMs: 1, truncated: false } } };',
    "}",
    "",
  ].join("\n"),
  previousHash: null,
};
const helper = {
  path: "implementation/tools.mjs",
  content: "export const value = 1;\n",
  previousHash: null,
};

function checkedReport(
  edit: Awaited<ReturnType<typeof mappedFixture>>["edit"],
  dependency = helper,
) {
  return {
    ...edit,
    contract: {
      ...edit.contract,
      nodes: {
        report: {
          ...edit.contract.nodes.report,
          guardrails: [
            {
              id: "verify-report",
              label: "Verify report",
              validation: "semantic",
              verification: {
                kind: "automated-check",
                role: "report-check",
                localChecker: {
                  path: checker.path,
                  sha256: digest(checker.content),
                  verify: "check",
                  outcomes: [
                    {
                      id: "reported",
                      evidence: ["report.v1.summary"],
                      artifacts: [],
                      next: null,
                      fixture: "example",
                    },
                  ],
                  dependencies: [
                    {
                      path: dependency.path,
                      sha256: digest(dependency.content),
                    },
                  ],
                },
              },
            },
          ],
        },
      },
      capabilities: {
        version: 3,
        features: ["conditional-routing", "revisioned-attempts"],
        durability: {
          version: 1,
          capabilities: [
            "mutation-locks",
            "revision-fences",
            "transition-journal",
            "verification-receipts",
          ],
          bounds: {
            runStateBytes: 262144,
            pendingActionBytes: 262144,
            trajectoryBytes: 8388608,
            artifactsBytes: 1048576,
            claimBytes: 16384,
            transitionJournalBytes: 1048576,
            runLockBytes: 16384,
            verificationReceiptBytes: 65536,
            verificationReceiptCount: 8,
          },
          schemaVersions: {
            runState: 1,
            pendingAction: 1,
            trajectory: 1,
            artifacts: 1,
            revisionClaim: 1,
            transitionJournal: 1,
            runLock: 1,
            verificationReceipt: 1,
          },
          findingCatalogVersion: 1,
        },
      },
    },
  };
}

it("rebuilds from a saved map with a new Node Skill prefix and rejects the previous confirmation", async () => {
  const { base, edit } = await mappedFixture();
  const map = base + "/working-dossier";
  const gate = base + "/gates/workflow-build";
  const saved = await call(map, "PATCH", edit);
  const old = await call(gate + "/preview", "POST", {});
  expect(old.plan).not.toHaveProperty("nodeSkillPrefix");
  const change = (nodeSkillPrefix: string) => ({
    revision: saved.revision,
    pinsHash: saved.pinsHash,
    editId: "shorten",
    contract: { ...edit.contract, nodeSkillPrefix },
  });
  await call(map, "PATCH", change("Bad/Name"), engineer, 400);
  const shortened = await call(map, "PATCH", change("rp"));
  const current = await call(gate + "/preview", "POST", {});
  expect(current.plan).toMatchObject({
    name: "report",
    nodeSkillPrefix: "rp",
    customNodes: [{ id: "report", implementation: { skill: "report-source" } }],
  });
  expect(current.preview.boundHashes.plan).not.toBe(
    old.preview.boundHashes.plan,
  );
  expect(current.preview.boundHashes.proposal).not.toBe(
    old.preview.boundHashes.proposal,
  );
  await call(
    gate + "/commit",
    "POST",
    {
      confirmationHash: old.preview.confirmationHash,
      requestId: "stale-build",
    },
    engineer,
    409,
  );
  async function build(confirmationHash: string, requestId: string) {
    await call(gate + "/commit", "POST", { confirmationHash, requestId });
    const done = await service.worker().runOnce();
    expect(done?.status, done?.error ?? "").toBe("succeeded");
    const pkg = (await call(base + "/package")).package;
    return pkg.files.map((file: { path: string }) => file.path);
  }
  const paths = await build(current.preview.confirmationHash, "short-build");
  expect(paths).toContain("rp-report/SKILL.md");
  expect(paths).not.toContain("report-report/SKILL.md");

  await call(map, "PATCH", {
    revision: shortened.revision,
    pinsHash: shortened.pinsHash,
    editId: "clear-prefix",
    contract: edit.contract,
  });
  const restored = await call(gate + "/preview", "POST", {});
  expect(restored.plan).not.toHaveProperty("nodeSkillPrefix");
  const rebuilt = await build(restored.preview.confirmationHash, "rebuild");
  expect(rebuilt).toContain("report-report/SKILL.md");
  expect(rebuilt).not.toContain("rp-report/SKILL.md");
}, 60000);

it("reuses only assembled writing on a prefix change, requiring a fresh review and evaluation", async () => {
  const { base, edit } = await mappedFixture();
  const { secret } = await call(
    "/me/tokens",
    "POST",
    {
      name: "Package review",
      scopes: ["engineer"],
      workflowRoles: await tokenRoles(service, engineer),
    },
    engineer,
    201,
  );
  const api = planningRequest(service);
  const gate = base + "/gates/workflow-build";
  const map = base + "/working-dossier";
  const build = async (prefix?: string, revised = false) => {
    const { revision, pinsHash } = await call(map);
    const next = await call(map, "PATCH", {
      ...(revision === 0 ? edit : {}),
      revision,
      pinsHash,
      editId: "map-" + revision,
      ...(revised && {
        fields: {
          "node/report/responsibility": {
            ...edit.fields["node/report/responsibility"],
            value: "Prepare a more detailed reviewed report.",
          },
        },
      }),
      contract: { ...edit.contract, nodeSkillPrefix: prefix },
    });
    const { preview } = await call(gate + "/preview", "POST", {});
    await call(gate + "/commit", "POST", {
      requestId: "generate-" + next.revision,
      confirmationHash: preview.confirmationHash,
    });
    const generation = await service.worker().runOnce();
    expect(generation?.status, generation?.error ?? "").toBe("succeeded");
    const { jobs } = await call(base + "/package/authoring");
    expect(jobs).toHaveLength(1);
    const [job] = jobs;
    const path = base + "/drafting-jobs/" + job.id;
    const prompt = (await call(path + "/prompt")).prompt;
    const claim = await api(
      path + "/claim",
      "POST",
      { revision: job.revision },
      engineer,
      200,
      secret,
    );
    const bundle = claim.contextBundle;
    const lease = {
      leaseId: claim.job.lease.id,
      contextHash: claim.job.contextHash,
    };
    const submit = (result: unknown, status = 200) =>
      api(
        path + "/submit",
        "POST",
        { ...lease, keepClaim: true, result },
        engineer,
        status,
        secret,
      );
    const finish = (assessmentHash: string, status = 200) =>
      api(
        path + "/finish",
        "POST",
        { ...lease, assessmentHash },
        engineer,
        status,
        secret,
      );
    const lane = (id: string) =>
      reportLaneOutput({
        ...bundle,
        authoring: { ...bundle.authoring, lane: id },
      });
    return {
      job,
      claim,
      bundle,
      lease,
      path,
      prompt,
      submit,
      finish,
      lane,
      vote: (hash: string) => quickReview(bundle, hash),
    };
  };
  const first = await build();
  expect(first.claim.assessment.state).toBe("draft-needed");
  const nodes = first.lane("skill-core");
  const contract =
    first.bundle.authoring.companion.handoff.nodeContext[0].contractMarkdown;
  nodes.artifacts[0].content += "\n\n" + contract + "\n";
  const writing = {
    laneOutput: first.lane("workflow-entry"),
    nodeGuidance: nodes,
  };
  const initial = await first.submit(writing);
  const revised = structuredClone(writing);
  revised.nodeGuidance.artifacts[0].content +=
    "\nCheck that the report has an author.\n";
  const updated = await first.submit(revised);
  expect(updated.assessment.reviewedDraftHash).not.toBe(
    initial.assessment.reviewedDraftHash,
  );
  const previous = await first.submit({
    ...revised,
    packageReview: first.vote(updated.assessment.reviewedDraftHash),
  });
  const original = await first.finish(previous.assessment.assessmentHash);
  expect(original.job.staged).toBe(true);
  const originalHash = (await call(base + "/package")).package.assembledHash;
  const next = await build("rp");
  expect(next.job.prefixReuse).toMatchObject({
    fromPrefix: "report",
    toPrefix: "rp",
    nodeCount: 1,
    packageId: first.job.packageId,
    packageHash: originalHash,
    jobId: first.job.id,
    resultHash: previous.job.currentResultHash,
  });
  expect(next.prompt).toContain("Review the reused package writing");
  expect(next.claim.instructions).not.toContain(
    "Save laneOutput and nodeGuidance first",
  );
  expect(next.claim.assessment).toMatchObject({
    state: "review-needed",
    prefixReuse: next.job.prefixReuse,
  });
  const saved = next.claim.job.result;
  expect(saved.packageReview).toBeUndefined();
  expect(saved.laneOutput.artifacts[0].content).toBe(
    revised.laneOutput.artifacts[0].content,
  );
  expect(saved.nodeGuidance.artifacts).toEqual([
    {
      path: "../rp-report/SKILL.md",
      content: revised.nodeGuidance.artifacts[0].content,
    },
  ]);
  expect(saved.nodeGuidance).toMatchObject(
    next.bundle.authoring.handoff.hashes,
  );
  expect(saved.nodeGuidance.claims[0].paths).toEqual(["../rp-report/SKILL.md"]);
  expect(saved.nodeGuidance.claims[0].evidence.join(" ")).toContain(
    previous.job.currentResultHash,
  );
  await next.finish(next.claim.assessment.assessmentHash, 409);
  const stale = await next.submit(
    {
      ...saved,
      packageReview: next.vote(updated.assessment.reviewedDraftHash),
    },
    400,
  );
  expect(stale.error.message).toContain("reviewedDraftHash");
  expect((await call(base + "/package")).package.assembledHash).toBeNull();
  const edited = structuredClone(saved);
  edited.laneOutput.artifacts[0].content += "\nCheck the title.\n";
  const savedEdit = await next.submit(edited);
  expect(savedEdit.assessment.reviewedDraftHash).not.toBe(
    next.claim.assessment.reviewedDraftHash,
  );
  const released = await api(
    next.path + "/release",
    "POST",
    next.lease,
    engineer,
    200,
    secret,
  );
  const resumed = await api(
    next.path + "/claim",
    "POST",
    { revision: released.job.revision },
    engineer,
    200,
    secret,
  );
  next.lease.leaseId = resumed.job.lease.id;
  expect(resumed.job.review.result).toEqual(edited);
  expect(resumed.assessment).toMatchObject({
    state: "review-needed",
    reviewedDraftHash: savedEdit.assessment.reviewedDraftHash,
    prefixReuse: next.job.prefixReuse,
  });
  const fresh = await next.submit({
    ...edited,
    packageReview: next.vote(resumed.assessment.reviewedDraftHash),
  });
  expect(fresh.assessment.state).toBe("ready-for-handoff");
  expect((await next.finish(fresh.assessment.assessmentHash)).job.staged).toBe(
    true,
  );
  const candidate = (await call(base + "/package")).package.assembledHash;
  expect(candidate).not.toBe(originalHash);
  expect((await call(base + "/evaluations")).jobs).toContainEqual(
    expect.objectContaining({
      evaluationPackageHash: candidate,
      status: "queued",
    }),
  );
  const changed = await build("new", true);
  expect(changed.claim.assessment.state).toBe("draft-needed");
  expect(changed.job.prefixReuse).toBeUndefined();
}, 60000);

it("checks all bindings before confirmation and lets only the Engineer supply the pinned files before generation", async () => {
  const { base, edit } = await mappedFixture();
  const map = base + "/working-dossier",
    gate = base + "/gates/workflow-build";
  const initial = await call(map, "PATCH", checkedReport(edit));
  expect(
    initial.readiness.find(
      (topic: { topic: string }) => topic.topic === "bindings",
    ).blockers,
  ).toHaveLength(2);
  const rejected = await call(gate + "/preview", "POST", {}, engineer, 409);
  expect(rejected.findings.map((f: { message: string }) => f.message)).toEqual(
    expect.arrayContaining([
      expect.stringContaining(checker.path),
      expect.stringContaining(helper.path),
    ]),
  );
  expect((await call(base + "/package")).jobs).toEqual([]);
  const { secret } = await call(
    "/me/tokens",
    "POST",
    {
      workflowRoles: await tokenRoles(service, engineer),
      name: "Draft files",
      scopes: ["engineer"],
    },
    engineer,
    201,
  );
  const api = planningRequest(service);
  const patch = {
    revision: initial.revision,
    pinsHash: edit.pinsHash,
    editId: "supply-files",
    implementation: { changes: [checker, helper] },
  };
  await call(map, "PATCH", patch, expert, 403);
  for (const wrong of [
    { ...helper, content: helper.content.trim() },
    { ...helper, previousHash: "a".repeat(64) },
    { ...helper, path: "implementation/unbound.mjs" },
    { ...helper, path: "implementation/../outside.mjs" },
    checker,
  ]) {
    await api(
      map,
      "PATCH",
      { ...patch, implementation: { changes: [checker, wrong] } },
      engineer,
      400,
      secret,
    );
  }
  expect((await call(map + "/job")).implementation).toEqual([]);
  const result = await api(map, "PATCH", patch, engineer, 200, secret);
  expect(result.content).toEqual(initial.content);
  expect(result.revision).toBe(2);
  expect((await api(map, "PATCH", patch, engineer, 200, secret)).revision).toBe(
    2,
  );
  expect((await call(map + "/job")).implementation).toHaveLength(2);
  const { preview } = await call(gate + "/preview", "POST", {});
  expect(preview.boundHashes.implementation).toMatch(/^[a-f0-9]{64}$/);
  expect(preview.records).toContainEqual(
    expect.objectContaining({ id: helper.path, hash: digest(helper.content) }),
  );
  const updated = { ...helper, content: "export const value = 2;\n" };
  const newMap = checkedReport(edit, updated);
  await call(map, "PATCH", { ...newMap, revision: 2, editId: "new-check" });
  expect(
    (await call(gate + "/preview", "POST", {}, engineer, 409)).error.message,
  ).toContain("differs from approved");
  await call(
    gate + "/commit",
    "POST",
    { requestId: "stale-checkers", confirmationHash: preview.confirmationHash },
    engineer,
    409,
  );
  await call(map, "PATCH", {
    ...patch,
    revision: 3,
    editId: "repair",
    implementation: {
      changes: [{ ...updated, previousHash: digest(helper.content) }],
    },
  });
  const { preview: current } = await call(gate + "/preview", "POST", {});
  expect(current.boundHashes.implementation).not.toBe(
    preview.boundHashes.implementation,
  );
  await api(
    gate + "/commit",
    "POST",
    { requestId: "no", confirmationHash: current.confirmationHash },
    engineer,
    403,
    secret,
  );
  await call(gate + "/commit", "POST", {
    requestId: "build",
    confirmationHash: current.confirmationHash,
  });
  const done = await service.worker().runOnce();
  expect(done?.status, done?.error ?? "").toBe("succeeded");
  const pkg = (await call(base + "/package")).package;
  for (const f of [checker, updated])
    expect(pkg.files).toContainEqual(
      expect.objectContaining({ path: f.path, sha256: digest(f.content) }),
    );
  expect((await call(base + "/package/authoring")).jobs).toMatchObject([
    { status: "queued", laneId: "workflow-entry" },
  ]);
  await call(
    map,
    "PATCH",
    { ...patch, revision: 4, editId: "after" },
    engineer,
    409,
  );
  expect((await call(base + "/package")).package.status).toBe("current");
}, 60000);

it("omits the build binding after the last working file is removed", async () => {
  const { base, edit } = await mappedFixture();
  const map = base + "/working-dossier";
  const gate = base + "/gates/workflow-build";
  await call(map, "PATCH", {
    ...checkedReport(edit),
    implementation: { changes: [checker] },
  });
  await call(map, "PATCH", {
    revision: 1,
    pinsHash: edit.pinsHash,
    editId: "remove-checker",
    implementation: {
      changes: [
        {
          path: checker.path,
          previousHash: digest(checker.content),
          content: null,
        },
      ],
    },
  });
  expect((await call(map + "/job")).implementation).toEqual([]);
  await call(map, "PATCH", { ...edit, revision: 2, editId: "remove-binding" });
  const { preview } = await call(gate + "/preview", "POST", {});
  expect(preview.boundHashes).not.toHaveProperty("implementation");
  await call(gate + "/commit", "POST", {
    requestId: "build-without-checker",
    confirmationHash: preview.confirmationHash,
  });
  expect((await service.worker().runOnce())?.status).toBe("succeeded");
});

async function startMappedWriter(withChecker = false) {
  const { base, workflow, fields, edit, evidence } = await mappedFixture();
  await call(
    base + "/working-dossier",
    "PATCH",
    withChecker
      ? {
          ...checkedReport(edit),
          implementation: { changes: [helper, checker] },
        }
      : edit,
  );
  const gate = base + "/gates/workflow-build";
  await call(gate + "/preview", "POST", {}, expert, 403);
  const last = await call(gate + "/preview", "POST", {});
  expect(last.plan.customNodes[0].implementation.skill).toBe("report-source");
  const submit = {
    confirmationHash: last.preview.confirmationHash,
    requestId: "build",
  };
  const built = await call(gate + "/commit", "POST", submit);
  expect(await call(gate + "/commit", "POST", submit)).toEqual(built);
  for (const stage of ["dossier", "plan", "proposal", "generation"])
    expect((await call(base + "/gates/" + stage)).confirmations).toEqual([]);
  const done = await service.worker().runOnce();
  expect(done?.error).toBeNull();
  expect(done?.status).toBe("succeeded");
  expect(
    (
      await call(
        base + "/package/authoring-jobs",
        "POST",
        { confirmed: true },
        engineer,
        201,
      )
    ).jobs,
  ).toEqual([]);
  const all = (await call(base + "/package/authoring")).jobs;
  expect(all.map((j: { laneId: string }) => j.laneId)).toEqual([
    "workflow-entry",
  ]);
  const { secret } = await call(
    "/me/tokens",
    "POST",
    {
      workflowRoles: await tokenRoles(service, engineer),
      name: "Mapped agent",
      scopes: ["engineer"],
    },
    engineer,
    201,
  );
  const api = planningRequest(service);
  const [job] = all;
  const path = base + "/drafting-jobs/" + job.id;
  const claim = await api(
    path + "/claim",
    "POST",
    { revision: job.revision },
    engineer,
    200,
    secret,
  );
  const bundle = claim.contextBundle;
  expect(claim.job.outputSchema.properties).toHaveProperty("packageReview");
  expect(claim.instructions).toContain("reviewedDraftHash");
  expect(claim.job.combinedPackage).toBe(true);

  const result = {
    laneOutput: reportLaneOutput(bundle),
    nodeGuidance: reportLaneOutput({
      ...bundle,
      authoring: {
        ...bundle.authoring,
        lane: "skill-core",
        handoff: bundle.authoring.companion.handoff,
      },
    }),
  };
  const materials = bundle.authoring.handoff.writerMaterials;
  expect(
    materials.fragments
      .map((fragment: { leaf: string }) => fragment.leaf)
      .sort(),
  ).toEqual(["reference/decision-points.md", "reference/recovery.md"]);
  const contract = bundle.authoring.companion.handoff.nodeContext.find(
    (node: { id: string }) => node.id === "report",
  ).contractMarkdown;
  result.nodeGuidance.artifacts[0]!.content += "\n\n" + contract + "\n";
  return {
    base,
    workflow,
    fields,
    edit,
    evidence,
    gate,
    submit,
    api,
    secret,
    path,
    job,
    claim,
    bundle,
    result,
  };
}

function quickReview(
  bundle: Awaited<ReturnType<typeof startMappedWriter>>["bundle"],
  reviewedDraftHash: string,
) {
  const output = reportLaneOutput({
    ...bundle,
    authoring: { ...bundle.authoring, lane: "skill-review" },
  });
  const { evidenceHash: _old, ...vote } = output.review!.voterEvidence[0]!;
  const bound = { ...vote, reviewedDraftHash };
  return {
    ...output,
    review: {
      ...output.review!,
      voterEvidence: [
        { ...bound, evidenceHash: hashAuthoringReviewVoterEvidence(bound) },
      ],
    },
  };
}

it("requires explicit finish for combined writing and preserves a submitted separate review after assembly fails", async () => {
  const { base, path, api, secret, claim, bundle, result } =
    await startMappedWriter();
  const post = (route: string, body: unknown, status = 200) =>
    api(route, "POST", body, engineer, status, secret);
  const lease = (job: typeof claim.job) => ({
    leaseId: job.lease.id,
    contextHash: job.contextHash,
  });
  const writing = await post(path + "/submit", {
    ...lease(claim.job),
    keepClaim: true,
    result,
  });
  const review = quickReview(bundle, writing.assessment.reviewedDraftHash);
  const submitted = await post(path + "/submit", {
    ...lease(claim.job),
    result: {
      ...result,
      packageReview: {
        ...review,
        schemaVersion: 2,
        findings: [
          {
            severity: "minor",
            problem: "Explain the example in the review.",
            fix: "Mention the report title.",
            disposition: {
              route: "lane",
              subject: "Explain the example",
              target: "skill-review:reference/skill-review.md",
              authority: "The reviewer",
              acceptance: "The example mentions the report title.",
            },
          },
        ],
      },
    },
  });
  expect(submitted.job).toMatchObject({ status: "submitted", lease: null });
  expect(submitted.assessment.state).toBe("awaiting-review");
  expect((await call(base + "/package")).package.assembledHash).toBeNull();
  expect((await call(base + "/evaluations")).jobs).toEqual([]);
  const resumed = await post(path + "/claim", {
    revision: submitted.job.revision,
  });
  const finished = await post(path + "/finish", {
    ...lease(resumed.job),
    assessmentHash: resumed.assessment.assessmentHash,
  });
  expect(finished.job.staged).toBe(true);
  const { observationId, findingId } = finished.assessment.findings[0];
  const { receipt } = await post(path + "/respond", {
    assessmentHash: finished.assessment.assessmentHash,
    requestId: "revise-review",
    action: "revise-lane",
    observationId,
    findingId,
  });
  const revisionPath = base + "/drafting-jobs/" + receipt.jobIds[0];
  const { job } = await call(revisionPath);
  expect(job.kind).toBe("review-vote");
  const separate = await post(revisionPath + "/claim", {
    revision: job.revision,
  });
  const laneOutput = reportLaneOutput(separate.contextBundle);
  laneOutput.artifacts[0].content += "\nOutput Schema: undeclared-report.v3.\n";
  const before = (await call(base + "/package")).package;
  const evaluations = (await call(base + "/evaluations")).jobs;
  const failed = await post(
    revisionPath + "/submit",
    {
      ...lease(separate.job),
      result: { laneOutput },
    },
    409,
  );
  expect(failed.findings).toContainEqual(
    expect.stringContaining("undeclared-report.v3"),
  );
  expect(failed.assessment).toMatchObject({
    state: "blocked",
    jobStatus: "submitted",
    blockers: failed.findings,
  });
  const saved = (await call(revisionPath)).job;
  expect(saved).toMatchObject({
    status: "submitted",
    currentResultHash: failed.assessment.resultHash,
    lease: null,
    result: { laneOutput },
  });
  expect((await call(base + "/package")).package).toEqual(before);
  expect((await call(base + "/evaluations")).jobs).toEqual(evaluations);
  const retry = await post(revisionPath + "/claim", {
    revision: saved.revision,
  });
  expect(retry.assessment.blockers).toEqual(failed.findings);
  const corrected = reportLaneOutput(retry.contextBundle);
  corrected.artifacts[0].content += "\nCheck the report title.\n";
  const ready = await post(revisionPath + "/submit", {
    ...lease(retry.job),
    keepClaim: true,
    result: { laneOutput: corrected },
  });
  expect(ready.assessment).toMatchObject({
    state: "ready-for-handoff",
    blockers: [],
  });
  const released = await post(revisionPath + "/release", lease(retry.job));
  expect(released.job.status).toBe("submitted");
  expect(released.job.staged).toBeUndefined();
  expect((await call(base + "/package")).package).toEqual(before);
  expect((await call(base + "/evaluations")).jobs).toEqual(evaluations);
  const reclaimed = await post(revisionPath + "/claim", {
    revision: released.job.revision,
  });
  expect(reclaimed.job.currentResultHash).toBe(ready.job.currentResultHash);
  const submittedReview = {
    ...lease(reclaimed.job),
    result: { laneOutput: corrected },
  };
  const staged = await post(revisionPath + "/submit", submittedReview);
  expect(staged.job).toMatchObject({ staged: true, result: { laneOutput } });
  expect(staged.assessment).toMatchObject({ state: "staged", blockers: [] });
  await post(revisionPath + "/submit", submittedReview, 409);
  const assembled = (await call(base + "/package")).package.assembledHash;
  expect(assembled).not.toBe(before.assembledHash);
  const jobs = (await call(base + "/evaluations")).jobs;
  expect(jobs).toHaveLength(evaluations.length + 1);
  expect(jobs).toContainEqual(
    expect.objectContaining({
      status: "queued",
      evaluationPackageHash: assembled,
    }),
  );
}, 60000);

async function groupedFindingQuestions() {
  const { base, path, api, secret, claim, result } = await startMappedWriter();
  const lease = {
    leaseId: claim.job.lease.id,
    contextHash: claim.job.contextHash,
  };
  const first = "Who can authorize recording the report?";
  const second = "Who can confirm the recorded report?";
  const findings = [first, second].map((problem) => ({
    severity: "important",
    problem,
    disposition: {
      route: "question",
      subject: "Recording authority",
      target: "/topics/guardrails",
      authority: problem === first ? "Report owner" : "Recording policy",
      acceptance: problem,
    },
  }));
  const { assessment } = await api(
    path + "/submit",
    "POST",
    {
      ...lease,
      keepClaim: true,
      result: {
        ...result,
        nodeGuidance: {
          ...result.nodeGuidance,
          schemaVersion: 2,
          status: "BLOCKED",
          findings,
        },
      },
    },
    engineer,
    200,
    secret,
  );
  const [a, b] = assessment.findings;
  expect(a.findingId).toBe(b.findingId);
  expect(a.observationId).not.toBe(b.observationId);
  expect([a.question, b.question]).toEqual([first, second]);
  const status = async () =>
    (await api(path + "/assessment", "GET", undefined, engineer, 200, secret))
      .assessment;
  const respond = async (
    item: { findingId: string; observationId: string },
    action: "answer" | "defer" | "instruct",
    text?: string,
  ) => {
    const current = await status();
    return (
      await api(
        path + "/respond",
        "POST",
        {
          ...(current.jobStatus === "claimed" && lease),
          assessmentHash: current.assessmentHash,
          requestId: crypto.randomUUID(),
          action,
          text,
          findingId: item.findingId,
          observationId: item.observationId,
        },
        engineer,
        200,
        secret,
      )
    ).receipt;
  };
  return { base, a, b, status, respond };
}

it("keeps each response and map citation with its question on a shared finding", async () => {
  const { base, a, b, status, respond } = await groupedFindingQuestions();
  const answer = await respond(b, "answer", "The supervisor confirms it.");
  expect(answer).toMatchObject({
    question: b.question,
    observationId: b.observationId,
  });
  expect((await status()).findings).toMatchObject([
    { interaction: "ask-in-chat", conversation: [] },
    { interaction: "answered", conversation: [{ id: answer.id }] },
  ]);
  const instruction = await respond(
    a,
    "instruct",
    "Keep both decisions explicit.",
  );
  const deferred = await respond(a, "defer");
  expect((await status()).findings).toMatchObject([
    {
      interaction: "manual",
      conversation: [{ id: instruction.id }, { id: deferred.id }],
    },
    {
      interaction: "answered",
      conversation: [{ id: answer.id }, { id: instruction.id }],
    },
  ]);
  const manual = async () =>
    (await call(base + "/questionnaire?includeSuggestions=false"))
      .manualFindingQuestions;
  expect(await manual()).toMatchObject([
    { question: a.question, id: deferred.id },
  ]);
  const map = base + "/working-dossier";
  const before = await call(map + "/job");
  expect(before.chatAnswers).toEqual([
    { id: answer.id, fieldId: answer.fieldId, text: answer.text },
  ]);
  await call(map, "PATCH", {
    revision: before.dossier.revision,
    pinsHash: before.dossier.pinsHash,
    editId: "cite-second",
    fields: {
      [answer.fieldId]: {
        state: "decision",
        value: answer.text,
        chatAnswerId: answer.id,
      },
    },
  });
  const other = await respond(a, "answer", "The owner authorizes it.");
  expect(await manual()).toEqual([]);
  const citation = async () =>
    (await call(map)).projection.fields.find(
      (field: { id: string }) => field.id === answer.fieldId,
    );
  expect((await citation()).blocker).toBeFalsy();
  const correction = await respond(b, "answer", "The deputy confirms it.");
  const after = await call(map + "/job");
  expect(after.chatAnswers).toHaveLength(2);
  expect(after.chatAnswers).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: other.id, text: other.text }),
      expect.objectContaining({ id: correction.id, text: correction.text }),
    ]),
  );
  expect((await citation()).blocker).toMatch(/chat answer changed/);
}, 60000);

it("links each deferred question to its own original Questionnaire draft", async () => {
  const { base, a, b, status, respond } = await groupedFindingQuestions();
  await respond(a, "answer", "The owner authorizes it.");
  const second = await respond(b, "defer");
  const { blockers } = await status();
  expect(blockers).not.toContain(a.question);
  expect(blockers).toContain(
    "Awaiting manual Questionnaire decision: " + b.question,
  );
  const first = await respond(a, "defer");
  const path = base + "/package/findings";
  const ask = async (manualId?: string, expected = 200) =>
    call(
      path,
      "POST",
      {
        action: "ask-expert",
        findingId: a.findingId,
        manualId,
        hash: (await call(path)).hash,
        confirmed: true,
        requestId: crypto.randomUUID(),
      },
      engineer,
      expected,
    );
  await ask(undefined, 409);
  await ask("outdated-question", 409);
  const draft = await ask(second.id);
  const questionnaire = base + "/questionnaire";
  const pending = async () =>
    (await call(questionnaire)).manualFindingQuestions;
  expect(await pending()).toMatchObject([
    { id: first.id, question: a.question, questionId: null },
    { id: second.id, question: b.question, questionId: draft.questionId },
  ]);
  expect((await status()).findings).toMatchObject([
    { interaction: "manual" },
    { interaction: "questionnaire", questionId: draft.questionId },
  ]);
  expect((await call(questionnaire)).questions).toMatchObject([
    { id: draft.questionId, text: b.question, rationale: "Recording policy" },
  ]);
  await call(questionnaire + "/questions/" + draft.questionId, "PATCH", {
    revision: 1,
    text: "Who confirms the final recording?",
    rationale: "Clarify the recording policy.",
    topic: "guardrails",
    targets: [{ kind: "field", id: "workflow/workflow/guardrails" }],
    evidence: [],
    assignees: [{ kind: "role", role: "Field expert" }],
    priority: 100,
  });
  expect(await ask(second.id)).toEqual(draft);
  const sibling = await ask(first.id);
  expect(sibling.questionId).not.toBe(draft.questionId);
  expect((await call(questionnaire)).questions).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: sibling.questionId, text: a.question }),
      expect.objectContaining({
        id: draft.questionId,
        text: "Who confirms the final recording?",
      }),
    ]),
  );
  expect((await status()).findings).toMatchObject([
    { questionId: sibling.questionId },
    { questionId: draft.questionId },
  ]);
  const round = questionnaire + "/rounds/" + draft.roundId;
  const { preview } = await call(round + "/publish-preview");
  await call(round + "/publish", "POST", {
    confirmed: true,
    confirmationHash: preview.confirmationHash,
  });
  const link = questionnaire + "/questions/" + draft.questionId;
  await call(
    link + "/answer",
    "PUT",
    { revision: 0, questionRevision: 2, text: "The supervisor." },
    expert,
  );
  await call(
    link + "/submit",
    "POST",
    { revision: 1, questionRevision: 2 },
    expert,
  );
  const withdrawal = {
    revision: 2,
    kind: "withdrawn",
    reason: "Covered by the supervisor policy.",
  };
  const decision = await call(link + "/resolution-preview", "POST", withdrawal);
  await call(link + "/resolve", "POST", {
    ...withdrawal,
    confirmed: true,
    confirmationHash: decision.preview.confirmationHash,
    requestId: "withdraw-reviewed-question",
  });
  expect(await pending()).toMatchObject([
    { id: first.id, question: a.question, questionId: sibling.questionId },
  ]);
}, 60000);

it("drafts the selected observation and respects an Engineer's reviewed wording", async () => {
  const { base, a, b, status, respond } = await groupedFindingQuestions();
  const path = base + "/package/findings";
  const command = async (value: object) =>
    call(path, "POST", {
      findingId: a.findingId,
      confirmed: true,
      hash: (await call(path)).hash,
      requestId: crypto.randomUUID(),
      ...value,
    });
  const draft = await command({
    action: "ask-expert",
    observationId: b.observationId,
  });
  expect((await status()).findings).toMatchObject([
    { interaction: "ask-in-chat" },
    { interaction: "questionnaire", questionId: draft.questionId },
  ]);
  const question = "Which role owns both decisions?";
  const { findings } = await call(path);
  await command({
    action: "group",
    observationIds: [a.observationId, b.observationId],
    disposition: { ...findings[0].disposition, acceptance: question },
  });
  const reviewed = await status();
  expect(reviewed.findings).toMatchObject([
    { question, interaction: "ask-in-chat" },
    { question, interaction: "ask-in-chat" },
  ]);
  const reply = await respond(b, "answer", "The report owner.");
  expect(reply.question).toBe(question);
  expect((await status()).findings).toMatchObject([
    { interaction: "answered", conversation: [{ id: reply.id }] },
    { interaction: "answered", conversation: [{ id: reply.id }] },
  ]);
}, 60000);

async function runMappedBuild(
  action:
    | "finish the writer"
    | "ask a question"
    | "edit files"
    | "replace checker"
    | "use chat answer"
    | "revise pause points",
) {
  const {
    base,
    workflow,
    fields,
    edit,
    evidence,
    gate,
    submit,
    api,
    secret,
    ...writer
  } = await startMappedWriter(
    action === "finish the writer" || action === "replace checker",
  );
  const editingFiles = action === "edit files" || action === "replace checker";
  {
    const { path, job, bundle, result } = writer;
    let { claim } = writer;
    if (result.nodeGuidance) {
      if (action === "finish the writer") {
        const invalid = structuredClone(result);
        invalid.nodeGuidance!.artifacts[0]!.content +=
          "\nNEXT: undeclared-writer-exit.\n";
        const rejected = await api(
          path + "/submit",
          "POST",
          {
            leaseId: claim.job.lease.id,
            contextHash: claim.job.contextHash,
            keepClaim: true,
            result: invalid,
          },
          engineer,
          400,
          secret,
        );
        expect(rejected.findings).toContainEqual(
          expect.stringContaining("undeclared-writer-exit"),
        );
      }
      const problem = "Who can authorize recording the report?";
      const finding = editingFiles
        ? {
            severity: "important",
            problem,
            disposition: {
              route: "implementation",
              subject: "Generate a report",
              target: "implementation/report.mjs",
              authority: "The source report",
              acceptance: "Reports contain a title.",
            },
          }
        : {
            severity: "important",
            problem,
            disposition: {
              route: "question",
              subject: "Recording authority",
              target: "/topics/guardrails",
              authority: "Report owner",
              acceptance: problem,
            },
          };
      const { job: blocked } = await api(
        path + "/submit",
        "POST",
        {
          leaseId: claim.job.lease.id,
          contextHash: claim.job.contextHash,
          result: {
            ...result,
            nodeGuidance: {
              ...result.nodeGuidance,
              schemaVersion: 2,
              status: "BLOCKED",
              findings: [finding],
            },
          },
        },
        engineer,
        200,
        secret,
      );
      const submitted = (await call(base + "/package/authoring")).jobs;
      expect(submitted).toMatchObject([{ id: job.id, status: "submitted" }]);
      expect(submitted[0].staged).toBeFalsy();
      const findingsPath = base + "/package/findings";
      const findings = await call(findingsPath);
      expect(findings.observations).toMatchObject([
        {
          job_id: job.id,
          lane: "skill-core",
          current: true,
          finding: { problem },
        },
      ]);
      if (editingFiles) {
        claim = await api(
          path + "/claim",
          "POST",
          { revision: blocked.revision },
          engineer,
          200,
          secret,
        );
        const assessment = claim.assessment;
        const ref = {
          leaseId: claim.job.lease.id,
          contextHash: claim.job.contextHash,
          assessmentHash: assessment.assessmentHash,
          findingId: assessment.findings[0].findingId,
          observationId: assessment.findings[0].observationId,
        };
        const { receipt } = await api(
          path + "/respond",
          "POST",
          { ...ref, requestId: "implement", action: "implement" },
          engineer,
          200,
          secret,
        );
        const childPath = base + "/drafting-jobs/" + receipt.jobIds[0];
        const { job: child } = await api(
          childPath,
          "GET",
          undefined,
          engineer,
          200,
          secret,
        );
        const childClaim = await api(
          childPath + "/claim",
          "POST",
          { revision: child.revision },
          engineer,
          200,
          secret,
        );
        const lease = {
          leaseId: childClaim.job.lease.id,
          contextHash: childClaim.job.contextHash,
        };
        const replacing = action === "replace checker";
        const text =
          (replacing ? checker.content : "") +
          "export function title(){return 'Report'}\n";
        const patch = (previousHash: string | null, status = 200) =>
          api(
            childPath + "/submit",
            "POST",
            {
              ...lease,
              keepClaim: true,
              result: {
                implementation: {
                  summary: "Return a title.",
                  changes: [
                    { path: checker.path, previousHash, content: text },
                  ],
                  tests: "Checked the title.",
                },
              },
            },
            engineer,
            status,
            secret,
          );
        const binding = (content: string) =>
          digest(
            JSON.stringify([
              { content, path: checker.path },
              { content: helper.content, path: helper.path },
            ]),
          );
        if (replacing) {
          const rejected = await patch(null, 409);
          expect(rejected.error.message).toContain("dispatched file");
          expect((await call(base + "/package")).package.status).toBe(
            "current",
          );
          const { preview } = await call(gate + "/preview", "POST", {});
          expect(preview.boundHashes.implementation).toBe(
            binding(checker.content),
          );
        }
        const { assessment: saved } = await patch(
          replacing ? digest(checker.content) : null,
        );
        const save = {
          ...lease,
          action: "save-working-files",
          assessmentHash: saved.assessmentHash,
          requestId: "save-files",
        };
        const written = await api(
          childPath + "/respond",
          "POST",
          save,
          engineer,
          200,
          secret,
        );
        expect(written.receipt.paths).toEqual(["implementation/report.mjs"]);
        expect(
          (
            await api(
              childPath + "/assessment",
              "GET",
              undefined,
              engineer,
              200,
              secret,
            )
          ).assessment.state,
        ).toBe("working-files-saved");
        expect(
          await api(
            childPath + "/respond",
            "POST",
            save,
            engineer,
            200,
            secret,
          ),
        ).toEqual(written);
        expect((await call(base + "/package")).package.status).toBe(
          "invalidated",
        );
        if (replacing) {
          const blocked = await call(
            gate + "/preview",
            "POST",
            {},
            engineer,
            409,
          );
          expect(blocked.error.message).toContain("differs from approved");
          const map = base + "/working-dossier";
          const denied = await call(
            map,
            "PATCH",
            {
              revision: 1,
              editId: "cannot-restore",
              pinsHash: edit.pinsHash,
              implementation: {
                changes: [{ ...checker, previousHash: digest(text) }],
              },
            },
            engineer,
            409,
          );
          expect(denied.error.message).toContain("assigned implementation job");
          const updated = checkedReport(edit);
          updated.contract.nodes.report.guardrails[0]!.verification.localChecker.sha256 =
            digest(text);
          await call(map, "PATCH", {
            ...updated,
            revision: 1,
            editId: "pin-replacement",
          });
          await call(
            gate + "/commit",
            "POST",
            { ...submit, requestId: "stale-original" },
            engineer,
            409,
          );
        }
        const next = await call(gate + "/preview", "POST", {});
        if (replacing)
          expect(next.preview.boundHashes.implementation).toBe(binding(text));
        await call(gate + "/commit", "POST", {
          confirmationHash: next.preview.confirmationHash,
          requestId: "build-edited",
        });
        expect((await service.worker().runOnce())?.status).toBe("succeeded");
        expect((await call(base + "/package")).package.files).toContainEqual(
          expect.objectContaining({
            path: "implementation/report.mjs",
            sha256: createHash("sha256").update(text).digest("hex"),
          }),
        );
        if (replacing) {
          expect((await call(base + "/package")).package.files).toContainEqual(
            expect.objectContaining({
              path: helper.path,
              sha256: digest(helper.content),
            }),
          );
          return;
        }
        const nextWriter = (await call(base + "/package/authoring")).jobs.find(
          (item: { laneId: string; status: string }) =>
            item.laneId === "workflow-entry" && item.status === "queued",
        );
        const nextClaim = await api(
          base + "/drafting-jobs/" + nextWriter.id + "/claim",
          "POST",
          { revision: nextWriter.revision },
          engineer,
          200,
          secret,
        );
        expect(nextClaim.contextBundle.authoring.priorGuidance).toContainEqual(
          expect.objectContaining({
            lane: "skill-core",
            jobId: job.id,
            packageId: job.packageId,
            artifacts: result.nodeGuidance!.artifacts.map(
              ({ path, content }: { path: string; content: string }) => ({
                path,
                content,
              }),
            ),
          }),
        );
        expect(nextClaim.contextBundle.authoring.findingHistory).toContainEqual(
          expect.objectContaining({
            id: ref.findingId,
            observations: expect.arrayContaining([
              expect.objectContaining({ lane: "skill-core" }),
            ]),
            work: expect.arrayContaining([
              expect.objectContaining({
                jobId: child.id,
                kind: "implement-finding",
              }),
            ]),
          }),
        );
        return;
      }
      if (action === "ask a question" || action === "use chat answer") {
        claim = await api(
          path + "/claim",
          "POST",
          { revision: blocked.revision },
          engineer,
          200,
          secret,
        );
        const baseReply = {
          leaseId: claim.job.lease.id,
          contextHash: claim.job.contextHash,
        };
        const status = async () =>
          (
            await api(
              path + "/assessment",
              "GET",
              undefined,
              engineer,
              200,
              secret,
            )
          ).assessment;
        let assessment = await status();
        expect(assessment).toMatchObject({
          state: "blocked",
          findings: [{ question: problem, interaction: "ask-in-chat" }],
        });
        const issue = findings.findings[0];
        const ref = {
          ...baseReply,
          findingId: issue.id,
          observationId: assessment.findings[0].observationId,
        };
        const answer = {
          ...ref,
          requestId: "chat-answer",
          assessmentHash: assessment.assessmentHash,
          action: "answer",
          text: "I authorize the report owner to decide.",
        };
        const answered = await api(
          path + "/respond",
          "POST",
          answer,
          engineer,
          200,
          secret,
        );
        expect(
          await api(path + "/respond", "POST", answer, engineer, 200, secret),
        ).toEqual(answered);
        await api(
          path + "/respond",
          "POST",
          { ...answer, requestId: "stale" },
          engineer,
          409,
          secret,
        );
        assessment = await status();
        expect(assessment.findings[0]).toMatchObject({
          interaction: "answered",
          conversation: [{ text: answer.text, personId: expect.any(String) }],
        });
        expect(
          (await call(base + "/questionnaire")).manualFindingQuestions,
        ).toEqual([]);
        if (action === "use chat answer") {
          const mapJob = await api(
            base + "/working-dossier/job",
            "GET",
            undefined,
            engineer,
            200,
            secret,
          );
          expect(mapJob.chatAnswers).toMatchObject([
            { text: answer.text, fieldId: "workflow/workflow/guardrails" },
          ]);
          const fieldId = mapJob.chatAnswers[0].fieldId;
          const chatAnswerId = mapJob.chatAnswers[0].id;
          const write = (value: string, key: string, expected: number) =>
            api(
              base + "/working-dossier",
              "PATCH",
              {
                revision: mapJob.dossier.revision,
                pinsHash: mapJob.dossier.pinsHash,
                editId: key,
                fields: {
                  [fieldId]: { state: "decision", value, chatAnswerId },
                },
              },
              engineer,
              expected,
              secret,
            );
          await write("A different instruction", "altered", 400);
          const saved = await write(answer.text, "exact", 200);
          expect(saved.content.fields[fieldId]).toMatchObject({
            value: answer.text,
            chatAnswerId,
          });
          expect((await call(base + "/questionnaire")).questions).toHaveLength(
            0,
          );
          const rebuilt = await call(gate + "/preview", "POST", {});
          await call(gate + "/commit", "POST", {
            confirmationHash: rebuilt.preview.confirmationHash,
            requestId: "build-chat-map",
          });
          expect((await service.worker().runOnce())?.status).toBe("succeeded");
          const changed = await status();
          expect(changed.relatedJobs).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                kind: "authoring-lane",
                status: "queued",
              }),
            ]),
          );
          expect(changed.state).toBe("superseded");
          await api(
            path + "/respond",
            "POST",
            {
              action: "answer",
              text: "Require the supervisor.",
              findingId: issue.id,
              observationId: ref.observationId,
              assessmentHash: changed.assessmentHash,
              requestId: "correct-after-edit",
            },
            engineer,
            200,
            secret,
          );
          const refreshed = await api(
            base + "/working-dossier",
            "GET",
            undefined,
            engineer,
            200,
            secret,
          );
          expect(
            refreshed.projection.fields.find((f: any) => f.id === fieldId)
              .blocker,
          ).toMatch(/chat answer changed/);
          return;
        }
        const held = await api(
          path + "/finish",
          "POST",
          { ...baseReply, assessmentHash: assessment.assessmentHash },
          engineer,
          409,
          secret,
        );
        expect(held.assessment.state).toBe("blocked");
        await api(
          path + "/respond",
          "POST",
          {
            ...ref,
            action: "defer",
            assessmentHash: assessment.assessmentHash,
            requestId: "defer-manual",
          },
          engineer,
          200,
          secret,
        );
        expect((await status()).findings[0].interaction).toBe("manual");
        const manualQuestions = (await call(base + "/questionnaire"))
          .manualFindingQuestions;
        expect(manualQuestions).toMatchObject([
          { question: problem, findingId: issue.id },
        ]);
        expect(
          (await call(base + "/questionnaire?includeSuggestions=false"))
            .manualFindingQuestions,
        ).toEqual(manualQuestions);
        expect((await call(base + "/package")).package.status).toBe("current");
        const ask = async () =>
          call(findingsPath, "POST", {
            action: "ask-expert",
            findingId: issue.id,
            hash: (await call(findingsPath)).hash,
            confirmed: true,
            requestId: crypto.randomUUID(),
          });
        const draft = await ask();
        expect(await ask()).toEqual(draft);
        const questionnaire = await call(base + "/questionnaire");
        expect(questionnaire.questions).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              id: draft.questionId,
              state: "draft",
              text: problem,
              topic: "guardrails",
              targets: [{ kind: "field", id: "workflow/workflow/guardrails" }],
            }),
          ]),
        );
        expect((await call(base + "/package")).package.status).toBe(
          "invalidated",
        );
        return;
      }
      const refused = await call(
        path + "/accept-preview",
        "POST",
        { revision: blocked.revision },
        engineer,
        409,
      );
      expect(refused.error.message).toContain("Package → Findings");
      claim = await api(
        path + "/claim",
        "POST",
        { revision: blocked.revision },
        engineer,
        200,
        secret,
      );
    }
    const lease = {
      leaseId: claim.job.lease.id,
      contextHash: claim.job.contextHash,
    };
    const submitDraft = (draft: unknown, status = 200) =>
      api(
        path + "/submit",
        "POST",
        { ...lease, result: draft, keepClaim: true },
        engineer,
        status,
        secret,
      );
    const first = await submitDraft(result);
    expect(first.assessment.state).toBe("review-needed");
    expect(first.assessment.reviewedDraftHash).toMatch(/^[a-f0-9]{64}$/);
    await api(
      path + "/finish",
      "POST",
      { ...lease, assessmentHash: first.assessment.assessmentHash },
      engineer,
      409,
      secret,
    );
    const reviewFor = (reviewedDraftHash: string) =>
      quickReview(bundle, reviewedDraftHash);
    if (action === "revise pause points") {
      const problem =
        "The manual handoff names a data dependency as a next stage.";
      const target = "pause-points:reference/decision-points.md";
      const saved = await api(
        path + "/submit",
        "POST",
        {
          ...lease,
          keepClaim: true,
          result: {
            ...result,
            packageReview: {
              ...reviewFor(first.assessment.reviewedDraftHash),
              schemaVersion: 2,
              status: "DONE_WITH_CONCERNS",
              summary: problem,
              findings: [
                {
                  severity: "important",
                  problem,
                  fix: "Refer to the current continuation.",
                  disposition: {
                    route: "lane",
                    subject: "Correct the manual handoff",
                    target,
                    authority: "The pause-points lane",
                    acceptance: "The guide names only executable handoffs.",
                  },
                },
              ],
            },
          },
        },
        engineer,
        200,
        secret,
      );
      const finding = saved.assessment.findings[0];
      expect(finding).toMatchObject({
        target,
        route: "lane",
        trackingStatus: "suggested",
      });
      const request = {
        ...lease,
        assessmentHash: saved.assessment.assessmentHash,
        findingId: finding.findingId,
        observationId: finding.observationId,
        requestId: "chat-revise-pause",
        action: "revise-lane",
      };
      const { receipt } = await api(
        path + "/respond",
        "POST",
        request,
        engineer,
        200,
        secret,
      );
      expect(receipt.jobIds).toHaveLength(1);
      expect(
        (await api(path + "/respond", "POST", request, engineer, 200, secret))
          .receipt,
      ).toEqual(receipt);
      const refreshed = await api(
        path + "/assessment",
        "GET",
        undefined,
        engineer,
        200,
        secret,
      );
      const alias = await api(
        path + "/respond",
        "POST",
        {
          ...request,
          assessmentHash: refreshed.assessment.assessmentHash,
          requestId: "chat-implement-lane",
          action: "implement",
        },
        engineer,
        200,
        secret,
      );
      expect(alias.receipt.jobIds).toEqual(receipt.jobIds);
      const childPath = base + "/drafting-jobs/" + receipt.jobIds[0];
      const { job: child } = await api(
        childPath,
        "GET",
        undefined,
        engineer,
        200,
        secret,
      );
      expect(child).toMatchObject({
        kind: "authoring-lane",
        laneId: "pause-points",
        packageId: job.packageId,
      });
      const assigned = await api(
        childPath + "/claim",
        "POST",
        { revision: child.revision },
        engineer,
        200,
        secret,
      );
      expect(assigned.contextBundle.findingWork).toMatchObject({
        findingIds: [finding.findingId],
        observations: expect.arrayContaining([
          expect.objectContaining({ id: finding.observationId }),
        ]),
        tasks: [
          expect.objectContaining({
            disposition: expect.objectContaining({ target }),
          }),
        ],
      });
      const childLease = {
        leaseId: assigned.job.lease.id,
        contextHash: assigned.job.contextHash,
      };
      const revised = await api(
        childPath + "/submit",
        "POST",
        {
          ...childLease,
          keepClaim: true,
          result: { laneOutput: reportLaneOutput(assigned.contextBundle) },
        },
        engineer,
        200,
        secret,
      );
      expect(revised.assessment.state).toBe("ready-for-handoff");
      const handed = await api(
        childPath + "/finish",
        "POST",
        { ...childLease, assessmentHash: revised.assessment.assessmentHash },
        engineer,
        200,
        secret,
      );
      expect(handed.job.staged).toBe(true);
      const following = (await call(base + "/package/authoring")).jobs;
      expect(
        following.find((entry: { id: string }) => entry.id === job.id).status,
      ).toBe("cancelled");
      expect(
        following.filter(
          (entry: { laneId: string; status: string }) =>
            entry.laneId === "workflow-entry" && entry.status === "queued",
        ),
      ).toHaveLength(1);
      return;
    }
    const operatorProof = {
      severity: "important",
      problem: "The operator confirms this Run's report on first use.",
      path: "implementation/report.mjs",
      impact: "The Run waits for the operator's confirmation.",
      fix: "Record the operator's decision on the exact report.",
      disposition: {
        route: "verification",
        due: "run",
        subject: "Operator confirmation for the report",
        target: "implementation/report.mjs",
        authority: "The Run operator",
        acceptance: "The Run records the confirmation for the exact report.",
      },
    };
    const writerResult = {
      ...result,
      nodeGuidance: {
        ...result.nodeGuidance,
        status: "DONE_WITH_CONCERNS",
        summary: operatorProof.problem,
        schemaVersion: 2,
        findings: [operatorProof],
      },
    };
    const materials = bundle.authoring.handoff.reviewMaterials;
    expect(materials.phase).toBe("pre-assembly");
    expect(
      materials.fragments.map((entry: { leaf: string }) => entry.leaf),
    ).toEqual(
      expect.arrayContaining([
        "reference/decision-points.md",
        "reference/recovery.md",
      ]),
    );
    for (const entry of [
      ...materials.fragments,
      materials.hook,
      materials.hookImplementation,
    ]) {
      const source = bundle.authoring.files.find(
        (file: { path: string }) => file.path === entry.path,
      );
      expect(createHash("sha256").update(source.text).digest("hex")).toBe(
        entry.sha256,
      );
    }
    expect(
      bundle.authoring.files.find(
        (file: { path: string }) => file.path === materials.hook.path,
      ).text,
    ).toContain("workflow-guard.mjs");
    const originalReview = reviewFor(first.assessment.reviewedDraftHash);
    const mirrored = await submitDraft({
      ...result,
      packageReview: {
        ...originalReview,
        schemaVersion: 2,
        findings: [operatorProof],
        review: { ...originalReview.review, findings: [operatorProof] },
      },
    });
    expect(mirrored.assessment.summary.findings).toBe(1);
    expect(mirrored.assessment.findings[0]).toMatchObject({
      lane: "skill-review",
      findingId: expect.any(String),
      interaction: "verify-during-run",
    });
    expect(
      (await call(base + "/package/findings")).observations.filter(
        (observation: { current: boolean }) => observation.current,
      ),
    ).toHaveLength(2);
    const typedReview = {
      ...originalReview,
      schemaVersion: 2,
      findings: [operatorProof],
    };
    const missingVoter = {
      ...typedReview,
      review: { ...typedReview.review, voterEvidence: undefined },
    };
    const invalidVote = await submitDraft(
      { ...result, packageReview: missingVoter },
      400,
    );
    expect(invalidVote.findings).toContainEqual(
      expect.stringContaining(
        "quick authoring review must include one provider voter",
      ),
    );
    const refusedVote = await submitDraft(
      {
        ...result,
        packageReview: {
          ...typedReview,
          status: "BLOCKED",
          summary: operatorProof.problem,
        },
      },
      400,
    );
    expect(refusedVote.findings).toContainEqual(
      expect.stringContaining("future Run receipt"),
    );
    const rejectedEdit = await submitDraft(
      { ...writerResult, packageReview: originalReview },
      400,
    );
    expect(rejectedEdit.error.message).toContain("without packageReview");
    const revised = await submitDraft(writerResult);
    expect(revised.assessment.reviewedDraftHash).not.toBe(
      first.assessment.reviewedDraftHash,
    );
    const stale = await submitDraft(
      { ...writerResult, packageReview: originalReview },
      400,
    );
    expect(stale.error.message).toContain("reviewedDraftHash");
    const review = reviewFor(revised.assessment.reviewedDraftHash);
    const tampered = structuredClone(originalReview);
    tampered.review.voterEvidence[0]!.reviewedDraftHash =
      revised.assessment.reviewedDraftHash;
    expect(
      (await submitDraft({ ...writerResult, packageReview: tampered }, 400))
        .findings,
    ).toContainEqual(expect.stringContaining("evidenceHash"));
    const undeclaredSchema = structuredClone(review);
    undeclaredSchema.artifacts[0].content +=
      "\nOutput Schema: undeclared-report.v3.\n";
    const pending = await submitDraft({
      ...writerResult,
      packageReview: undeclaredSchema,
    });
    const before = (await call(base + "/package")).package;
    const rejected = await api(
      path + "/finish",
      "POST",
      { ...lease, assessmentHash: pending.assessment.assessmentHash },
      engineer,
      409,
      secret,
    );
    expect(rejected.findings).toContainEqual(
      expect.stringContaining("undeclared-report.v3"),
    );
    const afterFailure = await api(
      path + "/assessment",
      "GET",
      undefined,
      engineer,
      200,
      secret,
    );
    expect(afterFailure.assessment).toMatchObject({
      state: "blocked",
      jobStatus: "claimed",
      revision: pending.job.revision,
      resultHash: pending.assessment.resultHash,
      blockers: rejected.findings,
    });
    expect(rejected.assessment).toEqual(afterFailure.assessment);
    expect((await call(base + "/package")).package).toEqual(before);
    expect((await call(base + "/evaluations")).jobs).toEqual([]);
    expect(
      (await call(base + "/package/authoring")).readiness.lanes["skill-review"]
        .blockers,
    ).toEqual(expect.arrayContaining(rejected.findings));
    const saved = await submitDraft({ ...writerResult, packageReview: review });
    expect(
      saved.assessment.lanes.map((record: { lane: string }) => record.lane),
    ).toEqual(["workflow-entry", "skill-core", "skill-review"]);
    await api(path + "/finish", "POST", lease, engineer, 409, secret);
    const staleFinish = await api(
      path + "/finish",
      "POST",
      { ...lease, assessmentHash: first.assessment.assessmentHash },
      engineer,
      409,
      secret,
    );
    expect(staleFinish.assessment).toEqual(saved.assessment);
    {
      expect(saved.assessment).toMatchObject({
        state: "ready-for-handoff",
        blockers: [],
        findings: [
          { evidenceDue: "run", interaction: "verify-during-run", choices: [] },
        ],
      });
      const released = await api(
        path + "/release",
        "POST",
        lease,
        engineer,
        200,
        secret,
      );
      expect(released.job).toMatchObject({
        status: "submitted",
        lease: null,
        currentResultHash: saved.job.currentResultHash,
      });
      expect(released.job.staged).toBeUndefined();
      expect((await call(base + "/package")).package).toEqual(before);
      expect((await call(base + "/evaluations")).jobs).toEqual([]);
      const resumed = await api(
        path + "/claim",
        "POST",
        { revision: released.job.revision },
        engineer,
        200,
        secret,
      );
      expect(resumed.assessment.state).toBe("ready-for-handoff");
      const handoff = {
        leaseId: resumed.job.lease.id,
        contextHash: resumed.job.contextHash,
        assessmentHash: resumed.assessment.assessmentHash,
      };
      const finished = await api(
        path + "/finish",
        "POST",
        handoff,
        engineer,
        200,
        secret,
      );
      expect(finished.job).toMatchObject({
        currentResultHash: saved.job.currentResultHash,
        staged: true,
      });
      await api(path + "/finish", "POST", handoff, engineer, 409, secret);
      const next = (await call(base + "/package/authoring")).jobs;
      expect(next).toMatchObject([
        { id: job.id, staged: true, combinedPackage: true },
      ]);
    }
  }
  const candidate = (await call(base + "/package")).package.assembledHash;
  expect(candidate).toMatch(/^[a-f0-9]{64}$/);
  await call(base + "/review/approve-preview", "POST", {}, owner, 409);
  expect((await call(base + "/evaluations")).jobs).toEqual([
    expect.objectContaining({
      status: "queued",
      evaluationPackageHash: candidate,
    }),
  ]);
  const evaluation = await service.worker().runOnce();
  expect(evaluation?.status, JSON.stringify(evaluation?.outcome)).toBe(
    "succeeded",
  );
  const review = await call(base + "/review", "GET", undefined, owner);
  expect(review.behavior).toMatchObject({
    mapRevision: 1,
    changes: expect.arrayContaining(["Report"]),
  });
  for (const action of ["approve", "publish"]) {
    const { preview } = await call(
      base + "/review/" + action + "-preview",
      "POST",
      {},
      owner,
    );
    await call(
      base + "/review/" + action,
      "POST",
      {
        confirmed: true,
        confirmationHash: preview.confirmationHash,
        requestId: "mapped-" + action,
      },
      owner,
    );
  }
  const { workflow: parent } = await call("/workflows/" + workflow.id);
  const { version } = await call(
    "/workflows/" + workflow.id + "/versions",
    "POST",
    { revision: parent.revision },
    engineer,
    201,
  );
  await service.runSourceCheckJobs();
  const next = "/workflows/" + workflow.id + "/versions/" + version.id;
  const sources = await call(next + "/gates/sources/preview", "POST", {});
  await call(next + "/gates/sources/commit", "POST", {
    confirmationHash: sources.preview.confirmationHash,
    requestId: "confirm-successor",
  });
  const nextMap = next + "/working-dossier";
  const job = await call(nextMap + "/job");
  const { publications } = await call(
    "/workflows/" + workflow.id + "/publications",
  );
  const publication = { id: publications[0].id, packageHash: candidate };
  const changed = { ...helper, content: "export const value = 3;\n" };
  const successor = {
    ...checkedReport(edit, changed),
    revision: job.dossier.revision,
    pinsHash: job.dossier.pinsHash,
    editId: "successor",
    implementation: {
      fromPublication: publication,
      changes: [{ ...changed, previousHash: digest(helper.content) }],
    },
  };
  await call(
    nextMap,
    "PATCH",
    {
      ...successor,
      implementation: {
        ...successor.implementation,
        fromPublication: { ...publication, packageHash: "a".repeat(64) },
      },
    },
    engineer,
    409,
  );
  await call(
    nextMap,
    "PATCH",
    {
      ...successor,
      implementation: { ...successor.implementation, changes: [changed] },
    },
    engineer,
    400,
  );
  expect((await call(nextMap + "/job")).dossier.revision).toBe(
    job.dossier.revision,
  );
  const prepared = await api(
    nextMap,
    "PATCH",
    successor,
    engineer,
    200,
    secret,
  );
  expect(prepared.implementation).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        path: checker.path,
        sha256: digest(checker.content),
      }),
      expect.objectContaining({
        path: changed.path,
        sha256: digest(changed.content),
      }),
    ]),
  );
  expect(prepared.implementation).toHaveLength(2);
  await call(
    nextMap,
    "PATCH",
    { ...successor, revision: prepared.revision, editId: "reseed" },
    engineer,
    409,
  );
  const nextGate = next + "/gates/workflow-build";
  const successorPreview = await call(nextGate + "/preview", "POST", {});
  await call(nextGate + "/commit", "POST", {
    confirmationHash: successorPreview.preview.confirmationHash,
    requestId: "successor-build",
  });
  const generation = await service.worker().runOnce();
  expect(generation?.status, generation?.error ?? "").toBe("succeeded");
  expect((await call(next + "/package/authoring")).jobs).toMatchObject([
    { laneId: "workflow-entry", status: "queued" },
  ]);
  const prior = await call(
    "/workflows/" +
      workflow.id +
      "/publications/" +
      publication.id +
      "/package?packageHash=" +
      candidate,
  );
  expect(prior.snapshot.inventory).toContainEqual(
    expect.objectContaining({
      path: helper.path,
      sha256: digest(helper.content),
    }),
  );
  await call(base + "/working-dossier", "PATCH", {
    ...edit,
    editId: "revised",
    revision: 1,
    fields: {
      ...fields,
      "node/report/responsibility": {
        state: "source",
        value: "Record report evidence.",
        evidence,
      },
    },
  });
  await call(
    gate + "/commit",
    "POST",
    { ...submit, requestId: "stale" },
    engineer,
    409,
  );
  expect((await call(base + "/package")).package.status).toBe("invalidated");
  expect(
    (
      await call(
        "/workflows/" + workflow.id + "/publications",
        "GET",
        undefined,
        owner,
      )
    ).publications[0].packageHash,
  ).toBe(candidate);
}
it(
  "binds a verbatim chat answer to a map decision and detects a correction",
  () => runMappedBuild("use chat answer"),
  60000,
);
it(
  "replaces a mapped checker through an assignment and rebuilds only after repinning",
  () => runMappedBuild("replace checker"),
  60000,
);
it(
  "saves an assigned package implementation from the active agent session",
  () => runMappedBuild("edit files"),
  60000,
);
it(
  "queues, claims and stages a qualified pause-points revision from the Engineer's chat",
  () => runMappedBuild("revise pause points"),
  60000,
);
it(
  "builds from one mapped revision, rechecks edits in one claim and fences stale builds",
  () => runMappedBuild("finish the writer"),
  180000,
);
it(
  "opens a field-linked draft question from an unreviewed writer finding and withdraws the candidate",
  () => runMappedBuild("ask a question"),
  60000,
);

function semantics(factId: string) {
  const topic = {
    summary: "Return the report; no additional behavior applies.",
    factIds: [factId],
  };
  return {
    nodes: [
      {
        id: "report",
        order: 0,
        responsibility: { summary: "Prepare the report.", factIds: [factId] },
      },
    ],
    topics: Object.fromEntries(
      [
        "inputs",
        "prerequisites",
        "bindings",
        "interfaces",
        "requiredSkillCalls",
        "augmentations",
        "outputSchemas",
        "completionEvidence",
        "decisions",
        "guardrails",
        "routes",
        "boundedCycles",
        "capabilities",
        "finalization",
        "executableDisclosures",
        "recoveryPolicy",
      ].map((name) => [name, topic]),
    ),
  };
}

describe("dossier versions", () => {
  it("refuses composition while the kernel's record readiness has blockers", async () => {
    const { base } = await setup();
    const { record } = await call(
      `${base}/questionnaire/inferences`,
      "POST",
      {
        topic: "interfaces",
        statement: "One report is sufficient.",
      },
      engineer,
      201,
    );
    const result = await call(
      `${base}/dossier/preview`,
      "POST",
      {},
      engineer,
      409,
    );
    expect(result.readiness).toContainEqual(
      expect.objectContaining({
        topic: "interfaces",
        ready: false,
        blockers: [
          {
            code: "unconfirmed-inference",
            record: { type: "inference", id: record.id, revision: 1 },
          },
        ],
      }),
    );
    expect((await call(`${base}/dossier`)).versions).toEqual([]);
  });

  it("composes one immutable canonical snapshot from acknowledged records and shows kernel validation findings", async () => {
    const { base } = await setup();
    const { factId, expertId, engineerId, question } =
      await confirmedFact(base);
    const input = semantics(factId);
    const invalid = await call(`${base}/dossier/preview`, "POST", {
      ...input,
      nodes: [],
    });
    expect(invalid.composition.findings).toContainEqual({
      path: "nodes",
      message: "At least one Node responsibility is required",
    });
    const { composition } = await call(
      `${base}/dossier/preview`,
      "POST",
      input,
    );
    expect(composition.findings).toEqual([]);
    expect(composition.hash).toBe(
      createHash("sha256").update(composition.canonicalJson).digest("hex"),
    );
    expect(JSON.parse(composition.canonicalJson)).toEqual(composition.snapshot);
    expect(composition.snapshot.dossier.workflow).toEqual({
      name: "report",
      goal: "Prepare a reviewed report.",
      intent: "new-skill",
      defaultLocale: "en",
    });
    expect(composition.snapshot.dossier.confirmedUserFacts).toEqual([
      {
        id: factId,
        statement: "Return a reviewed report.",
        provenance: {
          confirmedBy: engineerId,
          acknowledgedBy: expertId,
          answerRevisions: [
            { answerId: `${question.id}:${expertId}`, revision: 2 },
          ],
        },
      },
    ]);
    expect(composition.snapshot.ledger.items).toContainEqual(
      expect.objectContaining({
        record: { type: "confirmed-fact", id: factId, revision: 1 },
        relatedRecords: expect.arrayContaining([
          { type: "answer", id: `${question.id}:${expertId}`, revision: 2 },
        ]),
      }),
    );
    const { version } = await call(
      `${base}/dossier/compose`,
      "POST",
      { ...input, confirmationHash: composition.hash },
      engineer,
      201,
    );
    const replay = await call(`${base}/dossier/compose`, "POST", {
      topics: Object.fromEntries(Object.entries(input.topics).reverse()),
      nodes: input.nodes,
      confirmationHash: composition.hash,
    });
    expect(replay.version).toEqual(version);
    expect(
      (await call(`${base}/dossier`, "GET", undefined, owner)).versions,
    ).toEqual([version]);
    await call(
      `${base}/dossier/compose`,
      "POST",
      { ...input, nodes: [], confirmationHash: invalid.composition.hash },
      engineer,
      409,
    );
    expect((await call(`${base}/dossier`)).versions).toHaveLength(1);
  });

  it("lets the signed-in Workflow owner approve exactly the composed dossier hash", async () => {
    const { base } = await setup();
    const { factId } = await confirmedFact(base);
    const input = semantics(factId);
    const { composition } = await call(
      `${base}/dossier/preview`,
      "POST",
      input,
    );
    const { version } = await call(
      `${base}/dossier/compose`,
      "POST",
      { ...input, confirmationHash: composition.hash },
      engineer,
      201,
    );
    const inbox = await call("/me/inbox", "GET", undefined, owner);
    expect(inbox.items).toContainEqual(
      expect.objectContaining({
        gate: "dossier",
        kind: "gate-ready",
        state: "unread",
        href: expect.stringContaining("#dossier"),
      }),
    );
    await call(`${base}/gates/dossier/preview`, "POST", {}, engineer, 403);
    await call(`${base}/gates/dossier/preview`, "POST", {}, expert, 403);
    const { preview } = await call(
      `${base}/gates/dossier/preview`,
      "POST",
      {},
      owner,
    );
    expect(preview.boundHashes.dossier).toBe(version.hash);
    expect(preview.records).toContainEqual(
      expect.objectContaining({
        type: "dossier-version",
        id: version.id,
        hash: version.hash,
      }),
    );
    await call(
      `${base}/gates/dossier/commit`,
      "POST",
      { confirmationHash: "0".repeat(64), requestId: "approve-dossier" },
      owner,
      409,
    );
    const result = await call(
      `${base}/gates/dossier/commit`,
      "POST",
      {
        confirmationHash: preview.confirmationHash,
        requestId: "approve-dossier",
      },
      owner,
    );
    expect(result.confirmation.boundHashes.dossier).toBe(version.hash);
    expect(result.confirmation.actorId).toBe(
      (await call("/me", "GET", undefined, owner)).person.id,
    );
    expect(
      await call(
        `${base}/gates/dossier/commit`,
        "POST",
        {
          confirmationHash: preview.confirmationHash,
          requestId: "approve-dossier",
        },
        owner,
      ),
    ).toEqual(result);
    expect((await call(`${base}`)).version.stages).toContainEqual({
      id: "dossier",
      state: "done",
    });
    expect(
      (await call("/me/inbox", "GET", undefined, owner)).items
        .filter((i: { gate: string }) => i.gate === "dossier")
        .every((i: { state: string }) => i.state === "done"),
    ).toBe(true);
  });

  it("supersedes an approval atomically when a contained fact changes, preserves the artifact and replay, and notifies both responsible roles", async () => {
    const { base } = await setup();
    const { factId, question, content } = await confirmedFact(base);
    const input = semantics(factId);
    const { composition } = await call(
      `${base}/dossier/preview`,
      "POST",
      input,
    );
    const { version } = await call(
      `${base}/dossier/compose`,
      "POST",
      { ...input, confirmationHash: composition.hash },
      engineer,
      201,
    );
    const { preview } = await call(
      `${base}/gates/dossier/preview`,
      "POST",
      {},
      owner,
    );
    const commit = {
      confirmationHash: preview.confirmationHash,
      requestId: "approved-old-fact",
    };
    const approved = await call(
      `${base}/gates/dossier/commit`,
      "POST",
      commit,
      owner,
    );
    await call(`${base}/questionnaire/questions/${question.id}`, "PATCH", {
      ...content,
      revision: 1,
      text: "Which fields does the revised report contain?",
    });
    const { confirmation } = await call(`${base}/gates/dossier`);
    expect(confirmation).toEqual(
      expect.objectContaining({
        id: approved.confirmation.id,
        invalidatedAt: expect.any(String),
        invalidationReason: expect.stringContaining("records changed"),
      }),
    );
    expect(
      await call(`${base}/gates/dossier/commit`, "POST", commit, owner),
    ).toEqual(approved);
    const read = await call(`${base}/dossier`);
    expect(read.versions).toEqual([version]);
    expect(read.currentVersionId).toBeNull();
    expect((await call(base)).version.stages).toContainEqual({
      id: "dossier",
      state: "invalidated",
    });
    for (const person of [engineer, owner])
      expect(
        (await call("/me/inbox", "GET", undefined, person)).items,
      ).toContainEqual(
        expect.objectContaining({
          gate: "dossier",
          kind: "gate-invalidated",
          state: "unread",
        }),
      );
    const stale = await call(
      `${base}/gates/dossier/preview`,
      "POST",
      {},
      owner,
      409,
    );
    expect(stale.findings).toContainEqual(
      expect.objectContaining({ code: "DOSSIER_SUPERSEDED" }),
    );
  });

  it("selects an earlier dossier version again when its content is composed again, superseding the newer version's approval", async () => {
    const { base } = await setup();
    const { factId } = await confirmedFact(base);
    const compose = async (
      input: ReturnType<typeof semantics>,
      status = 201,
    ) => {
      const { composition } = await call(
        `${base}/dossier/preview`,
        "POST",
        input,
      );
      return (
        await call(
          `${base}/dossier/compose`,
          "POST",
          { ...input, confirmationHash: composition.hash },
          engineer,
          status,
        )
      ).version;
    };
    const approve = async (requestId: string) => {
      const { preview } = await call(
        `${base}/gates/dossier/preview`,
        "POST",
        {},
        owner,
      );
      return call(
        `${base}/gates/dossier/commit`,
        "POST",
        { confirmationHash: preview.confirmationHash, requestId },
        owner,
      );
    };
    const first = semantics(factId);
    const second = structuredClone(first);
    second.nodes[0].responsibility.summary =
      "Prepare and return the reviewed report.";
    const original = await compose(first);
    const replacement = await compose(second);
    const approved = await approve("approve-replacement");
    expect(approved.confirmation.boundHashes.dossier).toBe(replacement.hash);

    expect(await compose(first)).toEqual(original);
    const read = await call(`${base}/dossier`);
    expect(read.versions).toEqual([replacement, original]);
    expect(read).toMatchObject({
      headVersionId: original.id,
      currentVersionId: original.id,
    });
    const { confirmation } = await call(`${base}/gates/dossier`);
    expect(confirmation).toMatchObject({
      id: approved.confirmation.id,
      invalidationReason: expect.stringContaining("earlier dossier version"),
    });
    expect(confirmation.invalidatedAt).not.toBeNull();
    for (const person of [engineer, owner])
      expect(
        (await call("/me/inbox", "GET", undefined, person)).items,
      ).toContainEqual(
        expect.objectContaining({
          gate: "dossier",
          kind: "gate-invalidated",
          state: "unread",
        }),
      );
    expect(
      (await call("/me/inbox", "GET", undefined, owner)).items,
    ).toContainEqual(
      expect.objectContaining({
        gate: "dossier",
        kind: "gate-ready",
        state: "unread",
      }),
    );
    const { events } = await call(
      "/audit-events?action=dossier.reselected",
      "GET",
      undefined,
      admin,
    );
    expect(events).toEqual([
      expect.objectContaining({
        targetId: original.id,
        before: { revision: 2, hash: replacement.hash },
        after: { revision: 1, hash: original.hash },
      }),
    ]);

    const reapproved = await approve("approve-original-again");
    expect(reapproved.confirmation.boundHashes.dossier).toBe(original.hash);
    expect(
      (await call(`${base}/gates/dossier`)).confirmations.find(
        (c: { id: string }) => c.id === approved.confirmation.id,
      ).supersededBy,
    ).toBe(reapproved.confirmation.id);
    expect(await compose(first, 200)).toEqual(original);
    expect((await call(`${base}/gates/dossier`)).confirmation).toMatchObject({
      id: reapproved.confirmation.id,
      invalidatedAt: null,
    });
  });

  it("snapshots pinned source identities and evidence, supersedes on source fact changes, and requires a replacement approval", async () => {
    const { base, group } = await setup();
    const { skill } = await call(
      "/skills",
      "POST",
      { groupId: group.id, name: "prepare" },
      admin,
      201,
    );
    const text =
      "---\nname: prepare\ndescription: Prepare a report\n---\n\nReturn report text.\n";
    const files = [
      { path: "SKILL.md", content: Buffer.from(text).toString("base64") },
    ];
    const { preview: upload } = await call(
      `/skills/${skill.id}/upload-preview`,
      "POST",
      { files },
    );
    await call(
      `/skills/${skill.id}/versions`,
      "POST",
      { files, confirmed: true, expectedHash: upload.hash },
      engineer,
      201,
    );
    const pin = { skillId: skill.id, hash: upload.hash };
    await call(`${base}/pins`, "POST", pin, engineer, 201);
    await service.runSourceCheckJobs();
    async function confirm(gate: string, requestId: string, as = engineer) {
      const { preview } = await call(
        `${base}/gates/${gate}/preview`,
        "POST",
        {},
        as,
      );
      return call(
        `${base}/gates/${gate}/commit`,
        "POST",
        { confirmationHash: preview.confirmationHash, requestId },
        as,
      );
    }
    await confirm("sources", "sources");
    const content = {
      statement: "The Skill returns report text.",
      evidence: [
        {
          ...pin,
          path: "SKILL.md",
          startLine: 6,
          endLine: 6,
          fileHash: createHash("sha256").update(text).digest("hex"),
        },
      ],
    };
    const { record } = await call(
      `${base}/source-study/facts`,
      "POST",
      content,
      engineer,
      201,
    );
    await call(
      `${base}/dossier/preview`,
      "POST",
      semantics(record.id),
      engineer,
      409,
    );
    await confirm(`source-study/${skill.id}`, "study");
    const { composition } = await call(
      `${base}/dossier/preview`,
      "POST",
      semantics(record.id),
    );
    expect(composition.snapshot.dossier.sources).toEqual([
      expect.objectContaining({
        id: skill.id,
        name: "prepare",
        contentHash: upload.hash,
        location: "skills/prepare",
      }),
    ]);
    expect(composition.snapshot.dossier.sourceDerivedFacts).toEqual([
      {
        id: record.id,
        statement: content.statement,
        sourceId: skill.id,
        evidencePath: "SKILL.md",
      },
    ]);
    const { version } = await call(
      `${base}/dossier/compose`,
      "POST",
      { ...semantics(record.id), confirmationHash: composition.hash },
      engineer,
      201,
    );
    const first = await confirm("dossier", "first-dossier", owner);
    await call(`${base}/source-study/facts/${record.id}`, "PATCH", {
      ...content,
      statement: "The Skill returns a revised report.",
      revision: 1,
    });
    expect(
      (await call(`${base}/gates/dossier`)).confirmation.invalidatedAt,
    ).not.toBeNull();
    await confirm(`source-study/${skill.id}`, "study-again");
    const { composition: next } = await call(
      `${base}/dossier/preview`,
      "POST",
      semantics(record.id),
    );
    const { version: replacement } = await call(
      `${base}/dossier/compose`,
      "POST",
      { ...semantics(record.id), confirmationHash: next.hash },
      engineer,
      201,
    );
    expect(replacement.number).toBe(2);
    expect(replacement.hash).not.toBe(version.hash);
    const second = await confirm("dossier", "second-dossier", owner);
    const history = await call(`${base}/gates/dossier`);
    expect(
      history.confirmations.find(
        (c: { id: string }) => c.id === first.confirmation.id,
      ).supersededBy,
    ).toBe(second.confirmation.id);
    await call(`${base}/pins/${skill.id}`, "DELETE", { revision: 1 });
    expect(
      (await call(`${base}/gates/dossier`)).confirmation.invalidatedAt,
    ).not.toBeNull();
    expect((await call(`${base}/dossier`)).versions.at(-1)).toEqual(version);
  });

  it("refuses stale previews and caller-supplied facts, and keeps token readers from signing off", async () => {
    const { base, workflow } = await setup();
    const { factId } = await confirmedFact(base);
    const input = semantics(factId);
    await call(
      `${base}/dossier/preview`,
      "POST",
      { ...input, confirmedUserFacts: [] },
      engineer,
      400,
    );
    await call(`${base}/dossier/preview`, "POST", input, owner, 403);
    await call(`${base}/dossier/preview`, "POST", input, expert, 403);
    const { composition } = await call(
      `${base}/dossier/preview`,
      "POST",
      input,
    );
    await call(
      `${base}/dossier/compose`,
      "POST",
      { ...input, confirmationHash: composition.hash },
      engineer,
      201,
    );
    const { preview } = await call(
      `${base}/gates/dossier/preview`,
      "POST",
      {},
      owner,
    );
    const nextInput = {
      ...input,
      nodes: [
        {
          ...input.nodes[0],
          responsibility: {
            summary: "Prepare and return the reviewed report.",
            factIds: [factId],
          },
        },
      ],
    };
    const { composition: next } = await call(
      `${base}/dossier/preview`,
      "POST",
      nextInput,
    );
    const { version: latest } = await call(
      `${base}/dossier/compose`,
      "POST",
      { ...nextInput, confirmationHash: next.hash },
      engineer,
      201,
    );
    await call(
      `${base}/gates/dossier/commit`,
      "POST",
      {
        confirmationHash: preview.confirmationHash,
        requestId: "stale-approval",
      },
      owner,
      409,
    );
    expect((await call(`${base}/dossier`)).currentVersionId).toBe(latest.id);
    for (const person of [owner, engineer]) {
      const { secret } = await call(
        "/me/tokens",
        "POST",
        {
          workflowRoles: await tokenRoles(service, person),
          name: "Agent",
          scopes: ["engineer"],
        },
        person,
        201,
      );
      const headers = {
        authorization: `Bearer ${secret}`,
        "content-type": "application/json",
        "x-badger-agent-host": "test-agent",
      };
      expect(
        (await service.request(`/api/v1${base}/dossier`, { headers })).status,
      ).toBe(200);
      for (const route of [
        "dossier/preview",
        "dossier/compose",
        "gates/dossier/preview",
        "gates/dossier/commit",
      ])
        expect(
          (
            await service.request(`/api/v1${base}/${route}`, {
              method: "POST",
              headers,
              body: JSON.stringify({}),
            })
          ).status,
        ).toBe(403);
    }
    await call(
      `${base}/dossier`,
      "GET",
      undefined,
      { subject: "outsider", email: "outsider@example.com" },
      403,
    );
    await call(
      base.replace(workflow.id, "other-workflow") + "/dossier",
      "GET",
      undefined,
      admin,
      404,
    );
    const { record } = await call(
      `${base}/questionnaire/assumptions`,
      "POST",
      { topic: "inputs", statement: "The report needs no inputs." },
      engineer,
      201,
    );
    const blocked = await call(
      `${base}/dossier/compose`,
      "POST",
      { ...nextInput, confirmationHash: next.hash },
      engineer,
      409,
    );
    expect(blocked.readiness).toContainEqual(
      expect.objectContaining({
        topic: "inputs",
        blockers: [
          {
            code: "unresolved-assumption",
            record: { type: "assumption", id: record.id, revision: 1 },
          },
        ],
      }),
    );
  });
});
