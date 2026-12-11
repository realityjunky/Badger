import { tokenRoles } from "./fixtures/token-roles.js";
import { createHash } from "node:crypto";
import { afterEach, expect, it } from "vitest";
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
const uploader: TestPerson = {
  subject: "uploader",
  email: "uploader@example.com",
};
const script = "#!/bin/sh\nprintf example > output.txt\n";
let service: TestService;
afterEach(async () => service?.close());

async function call(
  path: string,
  method = "GET",
  body?: unknown,
  status = 200,
  as: TestPerson | string = engineer,
) {
  const response = await service.request(`/api/v1${path}`, {
    method,
    ...(typeof as === "string" ? {} : { as }),
    headers: {
      origin: "http://localhost",
      "content-type": "application/json",
      ...(typeof as === "string"
        ? {
            authorization: `Bearer ${as}`,
            "x-badger-agent-host": "Codex",
          }
        : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const value = await response.json();
  expect(response.status, JSON.stringify(value)).toBe(status);
  return value;
}

async function workflow(
  groupId: string,
  name: string,
  assignedEngineer = engineer,
) {
  const { workflow, version } = await call(
    "/workflows",
    "POST",
    {
      groupId,
      name,
      goal: "Study a script without executing it",
      intent: "new-skill",
      locale: "en",
    },
    201,
    admin,
  );
  const { binding } = await call(
    "/bindings",
    "POST",
    {
      scopeType: "workflow",
      scopeId: workflow.id,
      role: "Engineer",
      email: assignedEngineer.email,
    },
    201,
    admin,
  );
  return {
    workflow,
    version,
    engineerBinding: binding,
    base: `/workflows/${workflow.id}/versions/${version.id}`,
  };
}

async function setup(legacy = false) {
  service = await startTestService({
    environment: {
      BADGER_BOOTSTRAP_ADMINISTRATORS: admin.email,
      BADGER_ALLOWED_ORIGINS: "http://localhost",
      BADGER_LLM_CONFIG_FILE: "/retired-and-never-read.json",
      BADGER_LLM_KEY: "retired-configuration-is-ignored",
    },
  });
  const { group } = await call(
    "/groups",
    "POST",
    { name: "Research" },
    201,
    admin,
  );
  const own = await workflow(group.id, "uploader-library", uploader);
  const uploaderBinding = own.engineerBinding;
  const target = await workflow(group.id, "study-effects");
  const { skill } = await call(
    "/skills",
    "POST",
    { groupId: group.id, name: "example" },
    201,
    uploader,
  );
  const files = [
    {
      path: "SKILL.md",
      content: Buffer.from(
        "---\nname: example\ndescription: An effect fixture\n---\nRead scripts/run.sh.\n",
      ).toString("base64"),
    },
    { path: "scripts/run.sh", content: Buffer.from(script).toString("base64") },
  ];
  const { preview } = await call(
    `/skills/${skill.id}/upload-preview`,
    "POST",
    { files },
    200,
    uploader,
  );
  const { version } = await call(
    `/skills/${skill.id}/versions`,
    "POST",
    {
      files,
      confirmed: true,
      expectedHash: preview.hash,
    },
    201,
    uploader,
  );
  const pin = { skillId: skill.id, hash: version.hash };
  await call(`${target.base}/pins`, "POST", pin, 201);
  await service.runSourceCheckJobs();
  const { preview: sources } = await call(
    `${target.base}/gates/sources/preview`,
    "POST",
    {},
  );
  await call(`${target.base}/gates/sources/commit`, "POST", {
    confirmationHash: sources.confirmationHash,
    requestId: "confirm-sources",
  });
  const { secret } = await call(
    "/me/tokens",
    "POST",
    {
      workflowRoles: await tokenRoles(service, engineer),
      name: "Study Agent",
      scopes: ["engineer"],
    },
    201,
  );
  const suggestion = {
    ...pin,
    path: "scripts/run.sh",
    effects: ["local-writes"],
    rationale: "The script creates output.txt.",
    evidence: [
      {
        ...pin,
        path: "scripts/run.sh",
        fileHash: createHash("sha256").update(script).digest("hex"),
        startLine: 2,
        endLine: 2,
      },
    ],
    conditionalBehavior: "",
    uncertainty: "Are temporary files also written?",
  };
  if (legacy) {
    const { record } = await call(
      `${target.base}/source-study/facts`,
      "POST",
      {
        statement: "The earlier study recorded the output file.",
        evidence: suggestion.evidence,
      },
      201,
    );
    await call(`${target.base}/source-study/facts/${record.id}`, "DELETE", {
      revision: record.revision,
    });
  }
  return {
    ...target,
    groupId: group.id,
    own,
    uploaderBinding,
    skill,
    sourceVersion: version,
    pin,
    files,
    secret,
    suggestion,
    effects: `/skills/${skill.id}/versions/${version.hash}/effects`,
  };
}

async function studyDraft(
  fixture: Awaited<ReturnType<typeof setup>>,
  effects = [fixture.suggestion],
  accept = true,
) {
  const jobs = `${fixture.base}/drafting-jobs`;
  const { job } = await call(
    jobs,
    "POST",
    { kind: "source-study", skillId: fixture.skill.id, confirmed: true },
    201,
  );
  const claim = await call(
    `${jobs}/${job.id}/claim`,
    "POST",
    { revision: job.revision },
    200,
    fixture.secret,
  );
  expect(claim.contextBundle.scriptEffectContract.schemaVersion).toBe(1);
  expect(claim.files).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        path: "scripts/run.sh",
        versionHash: fixture.pin.hash,
      }),
    ]),
  );
  const result = {
    facts: [
      {
        statement: "The script creates output.txt.",
        evidence: fixture.suggestion.evidence,
      },
    ],
    interfaces: [],
    scriptEffects: effects,
  };
  const { job: submitted } = await call(
    `${jobs}/${job.id}/submit`,
    "POST",
    {
      leaseId: claim.job.lease.id,
      contextHash: job.contextHash,
      result,
    },
    200,
    fixture.secret,
  );
  if (!accept) return submitted;
  const { preview } = await call(`${jobs}/${job.id}/accept-preview`, "POST", {
    revision: submitted.revision,
    ...result,
  });
  const accepted = await call(`${jobs}/${job.id}/accept`, "POST", {
    revision: submitted.revision,
    ...result,
    confirmed: true,
    confirmationHash: preview.confirmationHash,
    requestId: `accept-${job.id}`,
  });
  return accepted.job;
}

it("dispatches optional script effect drafting as suggestions for one pinned Skill", async () => {
  const fixture = await setup();
  const jobs = `${fixture.base}/drafting-jobs`;
  const { job } = await call(
    jobs,
    "POST",
    { kind: "source-study", skillId: fixture.skill.id, confirmed: true },
    201,
  );
  const { prompt } = await call(`${jobs}/${job.id}/prompt`);
  expect(prompt).toContain("Draft script effects (optional)");
  expect(prompt).toContain("claim_job");
  expect(prompt).not.toContain("update the map or files");

  const { instructions, skills } = await call(
    `${jobs}/${job.id}/claim`,
    "POST",
    { revision: job.revision },
    200,
    fixture.secret,
  );
  expect(skills).toEqual([
    { skillId: fixture.skill.id, versionHash: fixture.pin.hash },
  ]);
  expect(instructions).toContain("scriptEffectContract in context.json");
  expect(instructions).toContain("Return the suggestions in result.json");
  expect(instructions).toContain("Send effect draft to uploader");
  expect(instructions).not.toMatch(
    /edit_skill_effect_review|handoff_skill_effect_reviews|edit_skill_files/u,
  );
});

it("saves session choices against exact pins and hands complete sets to their uploader atomically", async () => {
  const fixture = await setup();
  const { skill: second } = await call(
    "/skills",
    "POST",
    { groupId: fixture.groupId, name: "second" },
    201,
    uploader,
  );
  const files = fixture.files.map((file) =>
    file.path === "SKILL.md"
      ? {
          ...file,
          content: Buffer.from(
            "---\nname: second\ndescription: Second fixture\n---\nRead scripts/run.sh.\n",
          ).toString("base64"),
        }
      : file,
  );
  const { preview: upload } = await call(
    `/skills/${second.id}/upload-preview`,
    "POST",
    { files },
    200,
    uploader,
  );
  await call(
    `/skills/${second.id}/versions`,
    "POST",
    { files, confirmed: true, expectedHash: upload.hash },
    201,
    uploader,
  );
  const secondPin = { skillId: second.id, hash: upload.hash };
  await call(fixture.base + "/pins", "POST", secondPin, 201);
  const base = fixture.base + "/skill-effect-reviews",
    agent = fixture.secret;
  const status = () => call(base, "GET", undefined, 200, agent);
  expect((await status()).skills).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        ...fixture.pin,
        status: "not-reviewed",
        pendingCount: 1,
        ownUpload: false,
      }),
    ]),
  );
  await call(
    base + "?skillId=" + fixture.pin.skillId + "&hash=" + secondPin.hash,
    "GET",
    undefined,
    409,
    agent,
  );
  const draft = (
    pin: typeof fixture.pin,
    revision: number,
    answer: string,
  ) => ({
    ...pin,
    revision,
    note: "Track local writes.",
    changes: [
      {
        ...fixture.suggestion,
        ...pin,
        reviewed: false,
        uncertaintyAnswer: answer,
        evidence: fixture.suggestion.evidence.map(
          (citation: (typeof fixture.suggestion.evidence)[number]) => ({
            ...citation,
            ...pin,
          }),
        ),
      },
    ],
  });
  async function save(change: ReturnType<typeof draft>) {
    const preview = await call(base + "/preview", "POST", change, 200, agent);
    const approved = {
      ...change,
      previewHash: preview.previewHash,
      instruction: "Save the recommended local writes.",
    };
    await call(
      base + "/save",
      "POST",
      { ...approved, previewHash: "0".repeat(64) },
      409,
      agent,
    );
    const result = await call(base + "/save", "POST", approved, 200, agent);
    expect(
      (await call(base + "/save", "POST", approved, 200, agent)).revision,
    ).toBe(result.revision);
    return { ...change, revision: result.revision };
  }
  await save(draft(fixture.pin, 0, ""));
  await call(
    base + "/handoff",
    "POST",
    { selection: [{ ...fixture.pin, revision: 1 }] },
    409,
    agent,
  );
  await save(draft(fixture.pin, 1, "Only output.txt is written."));
  await save(draft(secondPin, 0, "Only output.txt is written."));
  const selected = [
    { ...fixture.pin, revision: 2 },
    { ...secondPin, revision: 1 },
  ];
  const prepare = async () =>
    (await call(base + "/handoff", "POST", { selection: selected }, 200, agent))
      .handoffs[0];
  const first = await prepare();
  expect(first).toMatchObject({ ownUpload: false, count: 2 });
  expect((await prepare()).id).toBe(first.id);
  const catalog = async (as: typeof uploader | string) =>
    (await call("/skills", "GET", undefined, 200, as)).handoffs;
  expect(await catalog(uploader)).toMatchObject([{ id: first.id }]);
  expect(await catalog(engineer)).toEqual([]);
  expect(await catalog(agent)).toEqual([]);
  const proposal = (
    await call(fixture.effects, "GET", undefined, 200, uploader)
  ).review;
  const unchanged = await call(
    fixture.effects,
    "POST",
    {
      revision: proposal.revision,
      scripts: proposal.content.scripts,
      note: proposal.content.note,
    },
    200,
    uploader,
  );
  expect(unchanged.review.hash).toBe(proposal.hash);
  expect(
    (
      await call(
        fixture.effects + "/preview",
        "POST",
        { revision: proposal.revision },
        200,
        uploader,
      )
    ).preview.revision,
  ).toBe(proposal.revision);
  const view = (id: string) => "/skill-effect-handoffs/" + id;
  const options = (id: string) => ({ confirmed: true, confirmationHash: id });
  await call(view(first.id), "GET", undefined, 404, engineer);
  await call(view(first.id) + "/refresh", "POST", {}, 404, engineer);
  await call(view(first.id) + "/refresh", "POST", {}, 403, agent);
  await call(
    view(first.id) + "/confirm",
    "POST",
    options(first.id),
    403,
    agent,
  );
  expect(
    (await call(view(first.id), "GET", undefined, 200, uploader)).sets,
  ).toHaveLength(2);
  await save(draft(secondPin, 1, "The operator selected output.txt."));
  const stale = await call(view(first.id), "GET", undefined, 200, uploader);
  expect(stale.stale).toBe(true);
  expect(stale.sets).toContainEqual(
    expect.objectContaining({
      skillId: second.id,
      current: false,
      samePin: true,
      revision: 1,
      currentRevision: 2,
    }),
  );
  await call(
    view(first.id) + "/confirm",
    "POST",
    options(first.id),
    409,
    uploader,
  );
  expect(
    (await status()).skills.every(
      (entry: { status: string }) => entry.status === "ready",
    ),
  ).toBe(true);
  selected[1]!.revision = 2;
  const refreshed = await call(
    view(first.id) + "/refresh",
    "POST",
    {},
    200,
    uploader,
  );
  expect(refreshed.id).not.toBe(first.id);
  const final = await prepare();
  expect(refreshed.id).toBe(final.id);
  expect(await catalog(uploader)).toMatchObject([{ id: final.id }]);
  expect(
    await call(view(final.id), "GET", undefined, 200, uploader),
  ).toMatchObject({ stale: false, confirmed: false, nothingPending: false });
  await call(
    view(final.id) + "/confirm",
    "POST",
    { confirmed: true, confirmationHash: first.id },
    400,
    uploader,
  );
  for (let attempt = 0; attempt < 2; attempt++)
    expect(
      (
        await call(
          view(final.id) + "/confirm",
          "POST",
          options(final.id),
          200,
          uploader,
        )
      ).confirmed,
    ).toBe(true);
  expect(
    (await status()).skills.every(
      (entry: { status: string; revision: number }) =>
        entry.status === "confirmed" && entry.revision === 3,
    ),
  ).toBe(true);
  const panel = await call(fixture.effects);
  expect(await catalog(uploader)).toEqual([]);
  expect(
    await call(view(first.id), "GET", undefined, 200, uploader),
  ).toMatchObject({ nothingPending: true });
  expect(panel.review).toMatchObject({
    actorId: panel.uploadedBy,
    kind: "confirmation",
    content: { instruction: "Save the recommended local writes." },
  });
  const correction = draft(
    fixture.pin,
    3,
    "The helper can also write a temporary copy.",
  );
  const correctionPreview = await call(
    base + "/preview",
    "POST",
    correction,
    200,
    agent,
  );
  const approved = {
    ...correction,
    previewHash: correctionPreview.previewHash,
    instruction: "Save the correction.",
  };
  const staged = await call(base + "/save", "POST", approved, 200, agent);
  expect(staged.correctionId).toBe(correctionPreview.previewHash);
  expect(
    (await call(base + "/save", "POST", approved, 200, agent)).correctionId,
  ).toBe(staged.correctionId);
  expect((await call(fixture.effects)).review.hash).toBe(panel.review.hash);
  const corrected = {
    ...fixture.pin,
    revision: 3,
    correctionId: staged.correctionId,
  };
  await call(
    base + "/handoff",
    "POST",
    { selection: [{ ...fixture.pin, revision: 3 }] },
    409,
    agent,
  );
  const correctionHandoff = (
    await call(
      base + "/handoff",
      "POST",
      { selection: [corrected] },
      200,
      agent,
    )
  ).handoffs[0];
  await call(fixture.base + "/pins/" + fixture.pin.skillId, "DELETE", {
    revision: 1,
  });
  expect(
    (await call(view(correctionHandoff.id), "GET", undefined, 200, uploader))
      .sets[0],
  ).toMatchObject({ samePin: false, currentHash: null });
  await call(
    view(correctionHandoff.id) + "/refresh",
    "POST",
    {},
    409,
    uploader,
  );
  await call(
    view(correctionHandoff.id) + "/confirm",
    "POST",
    options(correctionHandoff.id),
    409,
    uploader,
  );
  await call(fixture.base + "/pins", "POST", fixture.pin, 201);
  await call(
    view(correctionHandoff.id) + "/confirm",
    "POST",
    options(correctionHandoff.id),
    200,
    uploader,
  );
  expect((await call(fixture.effects)).review).toMatchObject({
    kind: "confirmation",
    revision: 4,
    content: {
      instruction: "Save the correction.",
      scripts: [
        { uncertaintyAnswer: "The helper can also write a temporary copy." },
      ],
    },
  });
});

it("keeps a reclaimed Source study editable after routing its own effect suggestions", async () => {
  const fixture = await setup();
  const job = await studyDraft(fixture, [fixture.suggestion], false);
  await call(`${fixture.effects}/route`, "POST", {
    workflowVersionId: fixture.version.id,
    jobId: job.id,
    jobRevision: job.revision,
    revision: 0,
  });
  const jobs = `${fixture.base}/drafting-jobs`;
  const { job: claimed } = await call(
    `${jobs}/${job.id}/claim`,
    "POST",
    {
      revision: job.revision,
    },
    200,
    fixture.secret,
  );
  const result = {
    ...job.result,
    facts: [
      {
        statement: "Follow-up: the script creates output.txt locally.",
        evidence: fixture.suggestion.evidence,
      },
    ],
  };
  const { job: saved } = await call(
    `${jobs}/${job.id}/submit`,
    "POST",
    {
      leaseId: claimed.lease.id,
      contextHash: job.contextHash,
      revision: claimed.revision,
      keepClaim: true,
      result,
    },
    200,
    fixture.secret,
  );
  expect(saved).toMatchObject({ status: "claimed", review: { result } });
});

it.each(["submitted", "accepted"] as const)(
  "refuses routing a %s Source study draft after its study inputs change",
  async (status) => {
    const fixture = await setup(status === "accepted");
    const job = await studyDraft(
      fixture,
      [fixture.suggestion],
      status === "accepted",
    );
    await call(
      `${fixture.base}/source-study/facts`,
      "POST",
      {
        statement: "Output is written in the current working directory.",
        evidence: fixture.suggestion.evidence,
      },
      201,
    );
    await call(
      `${fixture.effects}/route`,
      "POST",
      {
        workflowVersionId: fixture.version.id,
        jobId: job.id,
        jobRevision: job.revision,
        revision: 0,
      },
      409,
    );
    expect((await call(fixture.effects)).review).toBeNull();
  },
);

it.each(["submitted", "accepted"] as const)(
  "routes the latest saved effect suggestions from a %s job to the uploader",
  async (status) => {
    const fixture = await setup(status === "accepted");
    const original = await studyDraft(fixture, [fixture.suggestion], false);
    const path = `${fixture.base}/drafting-jobs/${original.id}`;
    const result = {
      ...original.result,
      scriptEffects: [
        {
          ...fixture.suggestion,
          rationale: "The Engineer reviewed the output.txt write.",
          conditionalBehavior: "Creates output.txt on every invocation.",
          uncertainty: null,
        },
      ],
    };
    const { job: saved } = await call(`${path}/review`, "POST", {
      revision: original.revision,
      result,
    });
    let current = saved;
    if (status === "accepted") {
      const { preview } = await call(`${path}/accept-preview`, "POST", {
        revision: saved.revision,
        ...result,
      });
      const accepted = await call(`${path}/accept`, "POST", {
        revision: saved.revision,
        ...result,
        confirmed: true,
        confirmationHash: preview.confirmationHash,
        requestId: "accept-saved-effect-suggestions",
      });
      current = accepted.job;
    }
    await call(
      `${fixture.effects}/route`,
      "POST",
      {
        workflowVersionId: fixture.version.id,
        jobId: original.id,
        jobRevision: original.revision,
        revision: 0,
      },
      409,
    );
    const routed = await call(`${fixture.effects}/route`, "POST", {
      workflowVersionId: fixture.version.id,
      jobId: current.id,
      jobRevision: current.revision,
      revision: 0,
    });
    expect(routed.review.kind).toBe("proposal");
    expect(routed.review.content.scripts).toEqual([
      {
        ...result.scriptEffects[0],
        reviewed: false,
        uncertaintyAnswer: "",
      },
    ]);
    const after = (await call(path)).job;
    expect(after.result).toEqual(original.result);
    expect(after.review.result).toEqual(result);
    expect((await call(fixture.effects)).findings).not.toEqual([]);
  },
);

it("keeps useful facts acceptable after routing that job's effect section", async () => {
  const fixture = await setup(true);
  const job = await studyDraft(fixture, [fixture.suggestion], false);
  const routed = await call(`${fixture.effects}/route`, "POST", {
    workflowVersionId: fixture.version.id,
    jobId: job.id,
    jobRevision: job.revision,
    revision: 0,
  });
  expect(routed.review.kind).toBe("proposal");
  const path = `${fixture.base}/drafting-jobs/${job.id}`;
  expect((await call(path)).job.status).toBe("submitted");
  const { preview } = await call(`${path}/accept-preview`, "POST", {
    revision: job.revision,
    ...job.result,
  });
  const accepted = await call(`${path}/accept`, "POST", {
    revision: job.revision,
    ...job.result,
    confirmed: true,
    confirmationHash: preview.confirmationHash,
    requestId: "facts-after-effects-routed",
  });
  expect(accepted.job.status).toBe("accepted");
  expect((await call(`${fixture.base}/source-study`)).facts).toEqual([
    expect.objectContaining({ status: "retired" }),
    expect.objectContaining({ status: "active" }),
  ]);
  expect((await call(fixture.effects)).review).toEqual(routed.review);
});

it("routes a Source study draft to its non-expert uploader, confirms the corrected set, and reuses the version", async () => {
  const fixture = await setup(true);
  const job = await studyDraft(fixture);
  expect((await call(`${fixture.base}/source-study`)).facts).toEqual([
    expect.objectContaining({ status: "retired" }),
    expect.objectContaining({ status: "active" }),
  ]);
  const { preview: beforeReview } = await call(
    `${fixture.base}/gates/source-study/${fixture.skill.id}/preview`,
    "POST",
    {},
  );
  expect((await call(fixture.effects)).review).toBeNull();
  const routed = await call(`${fixture.effects}/route`, "POST", {
    workflowVersionId: fixture.version.id,
    jobId: job.id,
    jobRevision: job.revision,
    revision: 0,
  });
  expect(routed.review.kind).toBe("proposal");
  const engineerDetail = await call(fixture.base);
  expect(engineerDetail.capabilities.manageSourceStudy).toBe(true);
  expect(engineerDetail.sourceStudy.effects).toEqual([
    expect.objectContaining({
      ...fixture.pin,
      canReview: false,
      review: routed.review,
    }),
  ]);
  const waiting = await call(
    `/workflows/${fixture.workflow.id}/notifications/waiting`,
  );
  expect(waiting.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "script-effect-review",
        href: expect.stringContaining("/source-reviews/"),
      }),
    ]),
  );
  await call(fixture.base, "GET", undefined, 403, uploader);
  await call(
    "/bindings",
    "POST",
    {
      scopeType: "workflow",
      scopeId: fixture.workflow.id,
      role: "Observer",
      email: uploader.email,
    },
    201,
    admin,
  );
  const uploaderDetail = await call(
    fixture.base,
    "GET",
    undefined,
    200,
    uploader,
  );
  expect(uploaderDetail.capabilities.manageSourceStudy).toBe(false);
  expect(uploaderDetail.sourceStudy.effects).toEqual([
    expect.objectContaining({
      ...fixture.pin,
      canReview: true,
      review: routed.review,
    }),
  ]);
  const inbox = await call("/me/inbox", "GET", undefined, 200, uploader);
  expect(inbox.pendingGateCount).toBe(0);
  expect(inbox.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        kind: "script-effect-review",
        href: expect.stringContaining("/source-reviews/"),
      }),
    ]),
  );
  await call(
    `${fixture.effects}/clarify`,
    "POST",
    { revision: routed.review.revision, note: "Check the exact output path." },
    200,
    uploader,
  );
  const engineerInbox = await call("/me/inbox");
  expect(engineerInbox.items).toContainEqual(
    expect.objectContaining({
      kind: "script-effect-review",
      gate: "script-effect-clarification",
      href: expect.stringContaining(
        `/source-reviews/${fixture.skill.id}/${fixture.pin.hash}`,
      ),
    }),
  );
  const current = await call(fixture.effects, "GET", undefined, 200, uploader);
  const rows = current.review.content.scripts.map((row: object) => ({
    ...row,
    reviewed: false,
    uncertaintyAnswer: "No; only output.txt is created.",
  }));
  const { review } = await call(
    fixture.effects,
    "POST",
    {
      revision: current.review.revision,
      scripts: rows,
    },
    200,
    uploader,
  );
  const { preview } = await call(
    `${fixture.effects}/preview`,
    "POST",
    { revision: review.revision },
    200,
    uploader,
  );
  expect(preview.scripts).toEqual(
    rows.map((row: object) => ({ ...row, reviewed: true })),
  );
  expect(
    (await call(fixture.effects, "GET", undefined, 200, uploader)).review,
  ).toEqual(review);
  await call(
    `${fixture.effects}/confirm`,
    "POST",
    {
      confirmationHash: preview.confirmationHash,
      requestId: "personal-confirmation",
    },
    403,
    admin,
  );
  const body = {
    confirmationHash: preview.confirmationHash,
    requestId: "personal-confirmation",
  };
  const confirmed = await call(
    `${fixture.effects}/confirm`,
    "POST",
    body,
    200,
    uploader,
  );
  expect(confirmed.review.kind).toBe("confirmation");
  expect(confirmed.review.content.scripts).toEqual(preview.scripts);
  expect(
    await call(`${fixture.effects}/confirm`, "POST", body, 200, uploader),
  ).toEqual(confirmed);
  expect(
    (await call("/me/inbox", "GET", undefined, 200, uploader)).items[0].state,
  ).toBe("done");
  const { preview: completion } = await call(
    `${fixture.base}/gates/source-study/${fixture.skill.id}/preview`,
    "POST",
    {},
  );
  expect(completion.confirmationHash).toBe(beforeReview.confirmationHash);
  await call(
    `${fixture.base}/gates/source-study/${fixture.skill.id}/commit`,
    "POST",
    {
      confirmationHash: completion.confirmationHash,
      requestId: "study-complete",
    },
  );
  expect((await call(`${fixture.base}/source-study`)).studies[0].studied).toBe(
    true,
  );
  const other = await workflow(fixture.groupId, "reuse-effects");
  await call(`${other.base}/pins`, "POST", fixture.pin, 201);
  const shared = await call(`${other.base}/source-study`);
  expect(shared.effects[0].review).toEqual(confirmed.review);
  expect(
    (await call("/me/inbox", "GET", undefined, 200, uploader)).items,
  ).toHaveLength(1);
});

it("leaves an unavailable uploader's review pending and exposes no retired provider endpoints", async () => {
  const fixture = await setup(true);
  const job = await studyDraft(fixture);
  await call(`${fixture.effects}/route`, "POST", {
    workflowVersionId: fixture.version.id,
    jobId: job.id,
    jobRevision: job.revision,
    revision: 0,
  });
  const own = await call(
    `/workflows/${fixture.own.workflow.id}`,
    "GET",
    undefined,
    200,
    admin,
  );
  const binding = own.bindings.find(
    (entry: { id: string }) => entry.id === fixture.uploaderBinding.id,
  );
  await call(
    `/bindings/${binding.id}`,
    "DELETE",
    { revision: binding.revision },
    200,
    admin,
  );
  const panel = await call(fixture.effects);
  expect(panel.uploaderAvailable).toBe(false);
  expect(panel.pendingReason).toMatch(
    /original uploader.*unavailable|no longer authorized/iu,
  );
  await call(fixture.effects, "GET", undefined, 404, uploader);
  await call(
    `${fixture.base}/gates/source-study/${fixture.skill.id}/preview`,
    "POST",
    {},
  );
  await call(
    `${fixture.effects}/confirm`,
    "POST",
    { confirmationHash: "f".repeat(64), requestId: "proxy" },
    403,
    admin,
  );
  expect(
    (await call(fixture.effects)).history.map(
      (entry: { kind: string }) => entry.kind,
    ),
  ).toEqual(["proposal"]);
  for (const path of [
    "/admin/llm",
    "/admin/llm/test",
    "/admin/llm/reload",
    `/skills/${fixture.skill.id}/side-effect-suggestions`,
  ])
    await call(
      path,
      path === "/admin/llm" ? "GET" : "POST",
      path === "/admin/llm" ? undefined : {},
      path === "/admin/llm" ? 404 : 405,
      admin,
    );
});

it("keeps partial and uncertain drafts pending, refuses unsupported declarations, and conflicts on stale previews", async () => {
  const fixture = await setup(true);
  const job = await studyDraft(fixture, []);
  await call(`${fixture.effects}/route`, "POST", {
    workflowVersionId: fixture.version.id,
    jobId: job.id,
    jobRevision: job.revision,
    revision: 0,
  });
  await call(
    `${fixture.effects}/preview`,
    "POST",
    { revision: 1 },
    409,
    uploader,
  );
  const row = {
    ...fixture.suggestion,
    reviewed: true,
    uncertaintyAnswer: "Only output.txt is written.",
  };
  for (const scripts of [
    [{ ...row, effects: ["unknown"] }],
    [{ ...row, effects: ["none", "network"] }],
    [{ ...row, effects: ["network", "network"] }],
    [row, row],
    [{ ...row, path: "scripts/missing.sh" }],
    [{ ...row, hash: "e".repeat(64) }],
    [{ ...row, evidence: [{ ...row.evidence[0], fileHash: "e".repeat(64) }] }],
    [{ ...row, evidence: [{ ...row.evidence[0], endLine: 50 }] }],
    [{ ...row, evidence: [{ ...row.evidence[0], path: "missing.txt" }] }],
  ])
    await call(
      fixture.effects,
      "POST",
      { revision: 1, scripts },
      400,
      uploader,
    );
  await call(
    `${fixture.effects}/route`,
    "POST",
    {
      workflowVersionId: fixture.version.id,
      jobId: job.id,
      jobRevision: job.revision - 1,
      revision: 1,
    },
    409,
  );
  await call(
    fixture.effects,
    "POST",
    { revision: 1, scripts: [row] },
    403,
    engineer,
  );
  await call(
    fixture.effects,
    "POST",
    { revision: 1, scripts: [row] },
    403,
    fixture.secret,
  );
  const { secret: uploaderToken } = await call(
    "/me/tokens",
    "POST",
    {
      workflowRoles: await tokenRoles(service, uploader),
      name: "Uploader Agent",
      scopes: ["engineer"],
    },
    201,
    uploader,
  );
  await call(
    `${fixture.effects}/confirm`,
    "POST",
    { confirmationHash: "f".repeat(64), requestId: "token" },
    403,
    uploaderToken,
  );
  const { review: clarification } = await call(
    `${fixture.effects}/clarify`,
    "POST",
    { revision: 1, note: "Please inspect temporary-file behavior." },
    200,
    uploader,
  );
  expect(clarification.kind).toBe("clarification");
  await call(
    `${fixture.effects}/preview`,
    "POST",
    { revision: clarification.revision },
    409,
    uploader,
  );
  const { review: uncertain } = await call(
    fixture.effects,
    "POST",
    {
      revision: clarification.revision,
      scripts: [{ ...row, uncertaintyAnswer: "" }],
    },
    200,
    uploader,
  );
  await call(
    `${fixture.effects}/preview`,
    "POST",
    { revision: uncertain.revision },
    409,
    uploader,
  );
  const { review } = await call(
    fixture.effects,
    "POST",
    { revision: uncertain.revision, scripts: [row] },
    200,
    uploader,
  );
  const citation = await call(
    `${fixture.effects}/evidence?path=scripts%2Frun.sh&fileHash=${row.evidence[0]!.fileHash}&startLine=2&endLine=2`,
    "GET",
    undefined,
    200,
    uploader,
  );
  expect(citation.lines).toEqual([
    { number: 2, text: "printf example > output.txt" },
  ]);
  const { preview } = await call(
    `${fixture.effects}/preview`,
    "POST",
    { revision: review.revision },
    200,
    uploader,
  );
  const { review: edited } = await call(
    fixture.effects,
    "POST",
    {
      revision: review.revision,
      scripts: [{ ...row, conditionalBehavior: "Always writes output.txt." }],
    },
    200,
    uploader,
  );
  await call(
    `${fixture.effects}/confirm`,
    "POST",
    { confirmationHash: preview.confirmationHash, requestId: "stale" },
    409,
    uploader,
  );
  await call(
    fixture.effects,
    "POST",
    { revision: review.revision, scripts: [row] },
    409,
    uploader,
  );
  const { preview: current } = await call(
    `${fixture.effects}/preview`,
    "POST",
    { revision: edited.revision },
    200,
    uploader,
  );
  const body = {
    confirmationHash: current.confirmationHash,
    requestId: "concurrent-confirmation",
  };
  const confirmations = await Promise.all([
    call(`${fixture.effects}/confirm`, "POST", body, 200, uploader),
    call(`${fixture.effects}/confirm`, "POST", body, 200, uploader),
  ]);
  expect(confirmations[1]).toEqual(confirmations[0]);
  expect(
    (await call(fixture.effects)).history.filter(
      (entry: { kind: string }) => entry.kind === "confirmation",
    ),
  ).toHaveLength(1);
  expect(
    (await call("/me/inbox", "GET", undefined, 200, uploader)).items.filter(
      (entry: { kind: string }) => entry.kind === "script-effect-review",
    ),
  ).toHaveLength(1);
});

it("forms and generates a workflow before any attestation and keeps its approvals current after a Skill review", async () => {
  const fixture = await setup();
  const { revision, pinsHash } = await call(`${fixture.base}/working-dossier`);
  const source = (value: string) => ({
    state: "source",
    value,
    evidence: fixture.suggestion.evidence,
  });
  const scriptFields = {
    responsibility: source("Create output.txt."),
    inputs: source("The script reads no input parameters."),
    outputSchemas: source("A file named output.txt."),
    executableDisclosures: source(
      "Writes output.txt in the working directory.",
    ),
  };
  await call(`${fixture.base}/working-dossier`, "PATCH", {
    editId: "document-script-use",
    revision,
    pinsHash,
    nodes: {
      example: {
        ...fixture.pin,
        order: 0,
        kind: "node",
        label: "Create report",
      },
    },
    fields: {
      "workflow/workflow/scope": source("Create the example output file."),
      "workflow/workflow/roles": {
        state: "decision",
        value: "The Engineer prepares the workflow.",
        reason: "The workflow team assigned this work.",
      },
      "node/example/trigger": source(
        "Run when the example output is requested.",
      ),
      ...Object.fromEntries(
        Object.entries(scriptFields).flatMap(([key, value]) => [
          [`skill/${fixture.skill.id}/${key}`, value],
          [`node/example/${key}`, value],
        ]),
      ),
    },
  });
  expect((await call(fixture.effects)).review).toBeNull();
  const approve = async (gate: string, as = engineer) => {
    const { preview: gatePreview } = await call(
      `${fixture.base}/gates/${gate}/preview`,
      "POST",
      {},
      200,
      as,
    );
    return call(
      `${fixture.base}/gates/${gate}/commit`,
      "POST",
      {
        confirmationHash: gatePreview.confirmationHash,
        requestId: `gate-${gate.replaceAll("/", "-")}`,
      },
      200,
      as,
    );
  };
  await approve("dossier", admin);
  const { skeleton: plan, dossierHash } = await call(`${fixture.base}/plan`);
  expect(plan.skillSources).toEqual([
    { name: "example", location: "skills/example" },
  ]);
  expect(plan.semanticDossier.topics.executableDisclosures.summary).toContain(
    "Writes output.txt in the working directory.",
  );
  plan.workflow.customNodes[0].implementation.skill = "example";
  const { composition } = await call(`${fixture.base}/plan/preview`, "POST", {
    plan,
    dossierHash,
  });
  expect(composition.findings).toEqual([]);
  const { version: planVersion } = await call(
    `${fixture.base}/plan/save`,
    "POST",
    {
      plan,
      dossierHash,
      confirmationHash: composition.hash,
      expectedVersionId: null,
    },
    201,
  );
  await approve("plan", admin);
  const { confirmation: proposal } = await approve("proposal", admin);
  await call(
    `${fixture.base}/proposal/initialize`,
    "POST",
    {
      proposalHash: proposal.boundHashes.proposal,
      confirmed: true,
      requestId: "effect-initialize",
    },
    202,
  );
  expect((await service.worker().runOnce())?.status).toBe("succeeded");
  const before = await call(`${fixture.base}/package`);
  const { confirmation: generation } = await approve("generation");
  await call(
    `${fixture.base}/package/generate`,
    "POST",
    {
      confirmed: true,
      confirmationHash: generation.confirmationHash,
      stateHash: before.currentStateHash,
      requestId: "effect-generate",
    },
    202,
  );
  expect((await service.worker().runOnce())?.status).toBe("succeeded");
  const packaged = await call(
    `${fixture.base}/package/file?path=reference%2Fresolved-skills.json`,
  );
  expect(
    JSON.parse(packaged.text)[0].sources[0].effectDeclaration,
  ).toBeUndefined();
  const { round } = await call(
    `${fixture.base}/questionnaire/rounds`,
    "POST",
    { title: "Future decisions" },
    201,
  );
  const { job: discovery } = await call(
    `${fixture.base}/drafting-jobs`,
    "POST",
    { kind: "draft-questions", roundId: round.id, confirmed: true },
    201,
  );

  const rows = [
    {
      ...fixture.suggestion,
      reviewed: false,
      uncertaintyAnswer: "Only output.txt is written.",
    },
  ];
  const manualReview = { revision: 0, scripts: rows };
  await call(fixture.effects, "POST", manualReview, 403);
  const { review } = await call(
    fixture.effects,
    "POST",
    manualReview,
    200,
    uploader,
  );
  expect(review.content).toMatchObject({
    sourceJobId: null,
    workflowVersionId: null,
  });
  const { preview } = await call(
    `${fixture.effects}/preview`,
    "POST",
    { revision: review.revision },
    200,
    uploader,
  );
  const { review: confirmed } = await call(
    `${fixture.effects}/confirm`,
    "POST",
    {
      confirmationHash: preview.confirmationHash,
      requestId: "optional-effects",
    },
    200,
    uploader,
  );
  const { version: dedup } = await call(
    `/skills/${fixture.skill.id}/versions`,
    "POST",
    {
      files: fixture.files,
      confirmed: true,
      expectedHash: fixture.pin.hash,
    },
    200,
  );
  expect(dedup.uploadedBy).toBe(fixture.sourceVersion.uploadedBy);
  expect((await call(fixture.effects)).review).toEqual(confirmed);
  const nextFiles = [
    ...fixture.files,
    {
      path: "config.json",
      content: Buffer.from('{"mode":"new"}\n').toString("base64"),
    },
  ];
  const { preview: next } = await call(
    `/skills/${fixture.skill.id}/upload-preview`,
    "POST",
    { files: nextFiles },
    200,
    uploader,
  );
  await call(
    `/skills/${fixture.skill.id}/versions`,
    "POST",
    { files: nextFiles, confirmed: true, expectedHash: next.hash },
    201,
    uploader,
  );
  const nextReview = await call(
    `/skills/${fixture.skill.id}/versions/${next.hash}/effects`,
  );
  expect(nextReview.review).toBeNull();
  expect(nextReview.findings[0].code).toBe("SCRIPT_EFFECTS_PENDING");
  const { group } = await call(
    "/groups",
    "POST",
    { name: "Separate boundary" },
    201,
    admin,
  );
  const { skill } = await call(
    "/skills",
    "POST",
    { groupId: group.id, name: "example" },
    201,
    admin,
  );
  await call(
    `/skills/${skill.id}/versions`,
    "POST",
    { files: fixture.files, confirmed: true, expectedHash: fixture.pin.hash },
    201,
    admin,
  );
  expect(
    (
      await call(
        `/skills/${skill.id}/versions/${fixture.pin.hash}/effects`,
        "GET",
        undefined,
        200,
        admin,
      )
    ).review,
  ).toBeNull();
  await call(
    fixture.effects,
    "POST",
    {
      revision: confirmed.revision,
      scripts: [
        {
          ...rows[0],
          effects: ["local-writes", "network"],
          conditionalBehavior:
            "The invoked tool can contact a remote endpoint.",
        },
      ],
      note: "Correct the invoked tool's possible behavior.",
    },
    200,
    uploader,
  );
  const current = await call(fixture.base);
  expect(current.version.stages).toContainEqual({
    id: "source-study",
    state: "done",
  });
  const dossierGate = await call(`${fixture.base}/gates/dossier`);
  expect(dossierGate.confirmation.invalidatedAt).toBeNull();
  expect(dossierGate.confirmation.boundHashes.dossier).toBe(dossierHash);
  expect(
    (await call(`${fixture.base}/gates/plan`)).confirmation.invalidatedAt,
  ).toBeNull();
  const plans = await call(`${fixture.base}/plan`);
  expect(plans.currentVersionId).toBe(planVersion.id);
  expect(plans.versions[0].canonicalJson).toBe(planVersion.canonicalJson);
  expect(
    await call(
      `${fixture.base}/package/file?path=reference%2Fresolved-skills.json`,
    ),
  ).toEqual(packaged);
  expect(
    (await call(`${fixture.base}/drafting-jobs/${discovery.id}`)).job.status,
  ).toBe("queued");
  const history = (await call(fixture.effects)).history;
  expect(
    history.find(
      (entry: { revision: number }) => entry.revision === confirmed.revision,
    ),
  ).toEqual(confirmed);
  await call(`${fixture.base}/gates/plan/preview`, "POST", {}, 200, admin);
});
