import { createHash } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import { trialRunReportHash } from "@realityjunky/badger";
import type { TestPerson, TestService } from "../src/testing/index.js";
import {
  assembledFixture,
  generateAndAssemble,
} from "./fixtures/evaluations.js";
import {
  admin,
  engineer,
  observer,
  owner,
  startPlanningService,
} from "./fixtures/planning.js";
import { tokenRoles } from "./fixtures/token-roles.js";

const operator: TestPerson = {
  subject: "operator",
  email: "operator@example.com",
};
const outsider: TestPerson = { subject: "outsider" };
let service: TestService;
afterEach(async () => service?.close());

const sha256 = (content: Buffer) =>
  createHash("sha256").update(content).digest("hex");

/** The full approved and published flow, reached through confirmed HTTP actions. */
async function publishedFixture() {
  service = await startPlanningService();
  const value = await assembledFixture(service);
  const { call, base, assembled, workflow } = value;
  await call(
    "/bindings",
    "POST",
    {
      scopeType: "workflow",
      scopeId: workflow.id,
      email: operator.email,
      role: "Operator",
    },
    admin,
    201,
  );
  await call(
    `${base}/evaluations`,
    "POST",
    {
      confirmed: true,
      packageHash: assembled.packageHash,
      requestId: "evaluate-trial",
    },
    engineer,
    202,
  );
  expect((await service.worker().runOnce())?.status).toBe("succeeded");
  const { preview: review } = await call(
    `${base}/review/approve-preview`,
    "POST",
    {},
    owner,
  );
  await call(
    `${base}/review/approve`,
    "POST",
    {
      confirmed: true,
      confirmationHash: review.confirmationHash,
      requestId: "approve-trial",
    },
    owner,
  );
  const { preview: publication } = await call(
    `${base}/review/publish-preview`,
    "POST",
    {},
    owner,
  );
  const published = await call(
    `${base}/review/publish`,
    "POST",
    {
      confirmed: true,
      confirmationHash: publication.confirmationHash,
      requestId: "publish-trial",
    },
    owner,
  );
  const publicationId = published.confirmation.id as string;
  return {
    ...value,
    publicationId,
    route: `/workflows/${workflow.id}/publications/${publicationId}/trials`,
    reviewPreview: review as { confirmationHash: string },
    publicationPreview: publication as {
      confirmationHash: string;
      records: { type: string }[];
    },
  };
}

/** A genuine second publication of the workflow, through confirmed HTTP actions. */
async function republish(
  fixture: Awaited<ReturnType<typeof publishedFixture>>,
  suffix: string,
) {
  const { call, base, workflow, secret } = fixture;
  const regenerated = await generateAndAssemble(service, fixture, {
    secret,
    suffix,
  });
  await call(
    `${base}/evaluations`,
    "POST",
    {
      confirmed: true,
      packageHash: regenerated.assembled.packageHash,
      requestId: `evaluate-${suffix}`,
    },
    engineer,
    202,
  );
  expect((await service.worker().runOnce())?.status).toBe("succeeded");
  const { preview: reviewPreview } = await call(
    `${base}/review/approve-preview`,
    "POST",
    {},
    owner,
  );
  // Repeated previews of the same state confirm the same hash.
  expect(
    (await call(`${base}/review/approve-preview`, "POST", {}, owner)).preview,
  ).toEqual(reviewPreview);
  await call(
    `${base}/review/approve`,
    "POST",
    {
      confirmed: true,
      confirmationHash: reviewPreview.confirmationHash,
      requestId: `approve-${suffix}`,
    },
    owner,
  );
  const { preview: publicationPreview } = await call(
    `${base}/review/publish-preview`,
    "POST",
    {},
    owner,
  );
  expect(
    (await call(`${base}/review/publish-preview`, "POST", {}, owner)).preview,
  ).toEqual(publicationPreview);
  const published = await call(
    `${base}/review/publish`,
    "POST",
    {
      confirmed: true,
      confirmationHash: publicationPreview.confirmationHash,
      requestId: `publish-${suffix}`,
    },
    owner,
  );
  const publicationId = published.confirmation.id as string;
  return {
    publicationId,
    route: `/workflows/${workflow.id}/publications/${publicationId}/trials`,
    packageHash: regenerated.assembled.packageHash as string,
    reviewPreview,
    publicationPreview,
  };
}

function trialReport(
  packageHash: string,
  options: {
    host?: string;
    exitCode?: number | null;
    timedOut?: boolean;
    expectations?: { id: string; pass: boolean; observed: string }[];
    transcript?: Buffer;
    transcriptPath?: string;
    reportedBytes?: number;
    reportedSha256?: string;
  } = {},
) {
  const transcript =
    options.transcript ?? Buffer.from("trial transcript\n", "utf8");
  const content = {
    schema: 1 as const,
    workflow: { name: "report", packageHash },
    host: options.host ?? "claude",
    fixtureHash: "f".repeat(64),
    agent: {
      argv: ["claude", "-p", "{prompt}"],
      exitCode: options.exitCode === undefined ? 0 : options.exitCode,
      timedOut: options.timedOut ?? false,
      startedAt: "2026-12-30T00:00:00.000Z",
      endedAt: "2026-12-30T00:01:00.000Z",
    },
    run: {
      runId: "run-1",
      status: "completed",
      nodesVisited: ["report"],
      trajectorySha256: "a".repeat(64),
    },
    artifacts: [
      { path: "outputs/report.md", sha256: "b".repeat(64), size: 12 },
    ],
    expectations: options.expectations ?? [
      { id: "report", pass: true, observed: "PASS" },
    ],
    transcript: {
      path: options.transcriptPath ?? "transcript.log",
      sha256: options.reportedSha256 ?? sha256(transcript),
      bytes: options.reportedBytes ?? transcript.length,
    },
  };
  return { ...content, reportHash: trialRunReportHash(content) };
}

const defaultTranscript = () => Buffer.from("trial transcript\n", "utf8");

async function submit(
  route: string,
  report: unknown,
  options: {
    as?: TestPerson;
    token?: string;
    transcript?: Buffer;
    filename?: string;
    fields?: Record<string, string | Blob>;
  } = {},
) {
  const form = new FormData();
  if (options.fields === undefined) {
    form.append(
      "report",
      typeof report === "string" ? report : JSON.stringify(report),
    );
    form.append(
      "transcript",
      new Blob([Uint8Array.from(options.transcript ?? defaultTranscript())]),
      options.filename ?? "transcript.log",
    );
  } else {
    for (const [name, value] of Object.entries(options.fields))
      form.append(name, value);
  }
  const response = await service.request(`/api/v1${route}`, {
    method: "POST",
    ...(options.token !== undefined
      ? {
          headers: {
            origin: "http://localhost",
            authorization: `Bearer ${options.token}`,
            "x-badger-agent-host": "Trial Agent",
          },
        }
      : {
          as: options.as ?? engineer,
          headers: { origin: "http://localhost" },
        }),
    body: form,
  });
  const value = await response.json().catch(() => null);
  return { status: response.status, value };
}

it("submits, lists, deduplicates, and serves an exact publication trial run with its report and transcript", async () => {
  const { call, route, publicationId, workflow, assembled, secret } =
    await publishedFixture();
  const transcript = defaultTranscript();
  const report = trialReport(assembled.packageHash);
  const created = await submit(route, report);
  expect(created.status).toBe(201);
  const trial = created.value.trial;
  expect(trial).toMatchObject({
    workflowId: workflow.id,
    publicationId,
    packageHash: assembled.packageHash,
    reportHash: report.reportHash,
    host: "claude",
    passed: true,
    submittedByName: "engineer",
    acceptedById: null,
    acceptedByName: null,
    acceptedAt: null,
  });
  expect(created.value.trial.submittedAt).toEqual(expect.any(String));

  const listed = await call(route, "GET", undefined, observer);
  expect(listed.trials).toEqual([trial]);
  await call(route, "GET", undefined, outsider, 403);

  const duplicate = await submit(route, report);
  expect(duplicate.status).toBe(200);
  expect(duplicate.value.trial).toEqual(trial);
  expect((await call(route, "GET", undefined, observer)).trials).toHaveLength(
    1,
  );

  expect(
    await call(`${route}/${trial.id}/report`, "GET", undefined, observer),
  ).toEqual(report);
  await call(`${route}/${trial.id}/report`, "GET", undefined, outsider, 403);
  await call(`${route}/missing-trial/report`, "GET", undefined, observer, 404);
  const bytes = await service.request(
    `/api/v1${route}/${trial.id}/transcript`,
    { as: observer },
  );
  expect(bytes.status).toBe(200);
  expect(bytes.headers.get("content-type")).toBe("application/octet-stream");
  expect(bytes.headers.get("content-disposition")).toContain(
    "filename*=UTF-8''transcript.log",
  );
  expect(Buffer.from(await bytes.arrayBuffer()).equals(transcript)).toBe(true);
  await call(
    `${route}/${trial.id}/transcript`,
    "GET",
    undefined,
    outsider,
    403,
  );

  // A failed trial is stored and displayed; it never hides a passing one.
  const failedTranscript = Buffer.from("failed trial transcript\n", "utf8");
  const failed = await submit(
    route,
    trialReport(assembled.packageHash, {
      exitCode: 1,
      transcript: failedTranscript,
    }),
    { transcript: failedTranscript },
  );
  expect(failed.status).toBe(201);
  expect(failed.value.trial.passed).toBe(false);
  expect(
    (await call(route, "GET", undefined, observer)).trials.map(
      (entry: { id: string; passed: boolean }) => [entry.id, entry.passed],
    ),
  ).toEqual(
    expect.arrayContaining([
      [trial.id, true],
      [failed.value.trial.id, false],
    ]),
  );

  // An Operator and an engineer-scoped Agent token may submit; an Observer may not.
  const operatorReport = trialReport(assembled.packageHash, { host: "codex" });
  const operatorSubmit = await submit(route, operatorReport, {
    as: operator,
  });
  expect(operatorSubmit.status).toBe(201);
  expect(operatorSubmit.value.trial.submittedByName).toBe("operator");
  const tokenReport = trialReport(assembled.packageHash, {
    host: "workbuddy",
  });
  const tokenSubmit = await submit(route, tokenReport, { token: secret });
  expect(tokenSubmit.status).toBe(201);
  expect(tokenSubmit.value.trial.host).toBe("workbuddy");
  const observerReport = trialReport(assembled.packageHash, {
    host: "antigravity",
  });
  const observerSubmit = await submit(route, observerReport, { as: observer });
  expect(observerSubmit.status).toBe(403);

  // Validation refusals keep the stored set unchanged.
  const before = (await call(route, "GET", undefined, observer)).trials;
  const wrongHash = await submit(route, {
    ...report,
    reportHash: "0".repeat(64),
  });
  expect(wrongHash.status).toBe(400);
  expect(wrongHash.value.error.message).toBe(
    "Trial run report hash does not match its contents",
  );
  const wrongPackage = await submit(route, trialReport("c".repeat(64)), {
    transcript: defaultTranscript(),
  });
  expect(wrongPackage.status).toBe(400);
  expect(wrongPackage.value.error.message).toBe(
    "The trial report is for a different package hash than this publication",
  );
  const wrongSha = await submit(
    route,
    trialReport(assembled.packageHash, {
      reportedSha256: "d".repeat(64),
    }),
  );
  expect(wrongSha.status).toBe(400);
  expect(wrongSha.value.error.message).toBe(
    "The transcript bytes and sha256 do not match the trial report",
  );
  const wrongBytes = await submit(
    route,
    trialReport(assembled.packageHash, {
      reportedBytes: defaultTranscript().length + 1,
    }),
  );
  expect(wrongBytes.status).toBe(400);
  expect(wrongBytes.value.error.message).toBe(
    "The transcript bytes and sha256 do not match the trial report",
  );
  const wrongHost = await submit(
    route,
    trialReport(assembled.packageHash, { host: "unknown-host" }),
  );
  expect(wrongHost.status).toBe(400);
  expect(wrongHost.value.error.message).toBe(
    "The trial host is not a supported operation host",
  );
  const malformed = await submit(route, "{");
  expect(malformed.status).toBe(400);
  expect(malformed.value.error.message).toBe(
    "The trial report is not valid JSON",
  );
  const schema = await submit(route, {
    ...report,
    schema: 2,
    reportHash: trialRunReportHash({ ...report, schema: 2 }),
  });
  expect(schema.status).toBe(400);
  expect(schema.value.error.message).toBe(
    "The trial report does not match the trial-run report schema",
  );
  const missing = await submit(route, report, {
    fields: { report: JSON.stringify(report) },
  });
  expect(missing.status).toBe(400);
  expect(missing.value.error.message).toBe(
    "Provide exactly the report and transcript form fields",
  );
  const notMultipart = await service.request(`/api/v1${route}`, {
    method: "POST",
    as: engineer,
    headers: {
      origin: "http://localhost",
      "content-type": "application/json",
    },
    body: JSON.stringify({ report }),
  });
  expect(notMultipart.status).toBe(400);
  expect((await notMultipart.json()).error.message).toBe(
    "Content-Type must be multipart/form-data",
  );
  const oversizedReport = await submit(route, "x".repeat(256 * 1024 + 1));
  expect(oversizedReport.status).toBe(413);
  expect(oversizedReport.value.error.message).toBe(
    "Trial reports are limited to 256 KiB",
  );
  const oversizedTranscript = await submit(route, report, {
    transcript: Buffer.alloc(2 * 1024 * 1024 + 1, 32),
  });
  expect(oversizedTranscript.status).toBe(413);
  expect(oversizedTranscript.value.error.message).toBe(
    "Trial transcripts are limited to 2 MiB",
  );
  expect((await call(route, "GET", undefined, observer)).trials).toEqual(
    before,
  );
}, 120_000);

it("accepts a trial run only for a Workflow owner or Administrator, in one transaction with an audit entry", async () => {
  const fixture = await publishedFixture();
  const { call, route, base, assembled, workflow } = fixture;
  const report = trialReport(assembled.packageHash);
  const submitted = await submit(route, report);
  expect(submitted.status).toBe(201);
  const trial = submitted.value.trial;

  const ownerInbox = await call("/me/inbox", "GET", undefined, owner);
  expect(ownerInbox.items).toContainEqual(
    expect.objectContaining({
      kind: "trial-submitted",
      gate: "publication",
      href: `${base}#review-publication`,
      state: "unread",
    }),
  );
  expect(
    (await call("/me/inbox", "GET", undefined, engineer)).items.filter(
      (item: { kind: string }) => item.kind === "trial-submitted",
    ),
  ).toEqual([]);
  // A submitted trial waits for owner acceptance; it is pending work, not a gate.
  expect(ownerInbox.pendingCount).toBe(1);
  expect(ownerInbox.pendingGateCount).toBe(0);
  const waiting = await call(
    `/workflows/${workflow.id}/notifications/waiting`,
    "GET",
    undefined,
    owner,
  );
  expect(waiting.items).toContainEqual(
    expect.objectContaining({ kind: "trial-submitted" }),
  );

  const accept = (as: TestPerson, requestId = "accept-trial") =>
    call(
      `${route}/${trial.id}/accept`,
      "POST",
      { confirmed: true, requestId },
      as,
    );
  for (const person of [engineer, operator, observer]) {
    const denied = await call(
      `${route}/${trial.id}/accept`,
      "POST",
      { confirmed: true, requestId: "not-owner" },
      person,
      403,
    );
    expect(denied.error.message).toBe(
      "Only a signed-in Workflow owner or Administrator accepts a trial run",
    );
  }
  await call(
    `${route}/${trial.id}/accept`,
    "POST",
    { confirmed: false, requestId: "accept-invalid" },
    owner,
    400,
  );
  await call(
    `${route}/${trial.id}/accept`,
    "POST",
    { confirmed: true, requestId: "bad id!" },
    owner,
    400,
  );
  await call(
    `${route}/${trial.id}/accept`,
    "POST",
    { confirmed: true, requestId: "accept-extra", extra: true },
    owner,
    400,
  );

  const { secret } = await call(
    "/me/tokens",
    "POST",
    {
      workflowRoles: await tokenRoles(service, owner),
      name: "Owner Agent",
      scopes: ["engineer"],
    },
    owner,
    201,
  );
  const tokenAccept = await service.request(
    `/api/v1${route}/${trial.id}/accept`,
    {
      method: "POST",
      headers: {
        origin: "http://localhost",
        "content-type": "application/json",
        authorization: `Bearer ${secret}`,
        "x-badger-agent-host": "Owner Agent",
      },
      body: JSON.stringify({ confirmed: true, requestId: "accept-token" }),
    },
  );
  expect(tokenAccept.status).toBe(403);

  const accepted = await accept(owner);
  expect(accepted.trial).toMatchObject({
    id: trial.id,
    acceptedByName: "owner",
    acceptedAt: expect.any(String),
  });
  expect(accepted.trial.acceptedById).toEqual(expect.any(String));
  const replay = await accept(owner, "accept-trial-again");
  expect(replay.trial).toEqual(accepted.trial);

  const acceptedInbox = await call("/me/inbox", "GET", undefined, owner);
  expect(
    acceptedInbox.items.find(
      (item: { kind: string }) => item.kind === "trial-submitted",
    ),
  ).toMatchObject({ state: "done" });

  const submittedAudit = await call(
    "/audit-events?action=publication_trial.submitted",
    "GET",
    undefined,
    admin,
  );
  expect(submittedAudit.events).toHaveLength(1);
  expect(submittedAudit.events[0]).toMatchObject({
    actorDisplayName: "engineer",
    actorEmail: engineer.email,
    targetType: "publication-trial",
    targetId: trial.id,
    after: { revision: 1, hash: report.reportHash },
    channel: "web",
  });
  const acceptedAudit = await call(
    "/audit-events?action=publication_trial.accepted",
    "GET",
    undefined,
    admin,
  );
  expect(acceptedAudit.events).toHaveLength(1);
  expect(acceptedAudit.events[0]).toMatchObject({
    actorDisplayName: "owner",
    actorEmail: owner.email,
    targetType: "publication-trial",
    targetId: trial.id,
    after: { revision: 2, hash: report.reportHash },
    channel: "web",
  });

  // A trial is bound to its exact publication and never moves to another one:
  // regenerating and publishing again creates a second, distinct publication.
  const second = await republish(fixture, "other-publication");
  expect(second.publicationId).not.toBe(fixture.publicationId);
  await call(
    `${second.route}/${trial.id}/accept`,
    "POST",
    { confirmed: true, requestId: "accept-other-publication" },
    owner,
    404,
  );
  await call(
    `${second.route}/${trial.id}/report`,
    "GET",
    undefined,
    owner,
    404,
  );
  expect((await call(second.route, "GET", undefined, owner)).trials).toEqual(
    [],
  );
  const stillFirst = await call(route, "GET", undefined, owner);
  expect(stillFirst.trials).toHaveLength(1);
  expect(stillFirst.trials[0]).toMatchObject({
    id: trial.id,
    publicationId: fixture.publicationId,
    acceptedAt: accepted.trial.acceptedAt,
  });
  await call(
    `${route}/missing-trial/accept`,
    "POST",
    { confirmed: true, requestId: "accept-missing-trial" },
    owner,
    404,
  );

  // An accepted trial is listed as evidence in the publication review preview
  // without changing the approval requirements.
  const { preview } = await call(
    `${base}/review/approve-preview`,
    "POST",
    {},
    owner,
  );
  expect(preview.records).toEqual(
    expect.arrayContaining([
      {
        type: "trial-run",
        id: trial.id,
        label: "Accepted trial run · claude · passed",
        hash: report.reportHash,
      },
    ]),
  );
  const { preview: publicationPreview } = await call(
    `${base}/review/publish-preview`,
    "POST",
    {},
    owner,
  );
  expect(publicationPreview.records).toEqual(
    expect.arrayContaining([
      {
        type: "trial-run",
        id: trial.id,
        label: "Accepted trial run · claude · passed",
        hash: report.reportHash,
      },
    ]),
  );
}, 180_000);

it("publishes with no trials and keeps the requirements unchanged after a failed trial", async () => {
  const fixture = await publishedFixture();
  const { call, route, base, assembled } = fixture;
  const readinessBefore = (
    await call(`${base}/review`, "GET", undefined, owner)
  ).readiness;
  expect(readinessBefore.state).toBe("publishable");
  expect(readinessBefore.blockers).toEqual([]);
  expect((await call(route, "GET", undefined, owner)).trials).toEqual([]);
  const { preview: reviewBefore } = await call(
    `${base}/review/approve-preview`,
    "POST",
    {},
    owner,
  );
  const { preview: publicationBefore } = await call(
    `${base}/review/publish-preview`,
    "POST",
    {},
    owner,
  );
  expect(
    [...reviewBefore.records, ...publicationBefore.records].filter(
      (record) => record.type === "trial-run",
    ),
  ).toEqual([]);

  // A failed trial can be submitted and displayed; it is never evidence and
  // never blocks publication or changes the approval requirements.
  const transcript = Buffer.from("failed trial transcript\n", "utf8");
  const failed = await submit(
    route,
    trialReport(assembled.packageHash, {
      exitCode: 1,
      transcript,
      expectations: [{ id: "report", pass: false, observed: "missing" }],
    }),
    { transcript },
  );
  expect(failed.status).toBe(201);
  expect(failed.value.trial.passed).toBe(false);
  expect(failed.value.trial.acceptedAt).toBeNull();
  const listed = (await call(route, "GET", undefined, owner)).trials;
  expect(listed).toHaveLength(1);
  expect(listed[0]).toMatchObject({
    host: "claude",
    passed: false,
    acceptedAt: null,
  });

  const readinessAfter = (await call(`${base}/review`, "GET", undefined, owner))
    .readiness;
  expect(readinessAfter).toEqual(readinessBefore);
  const { preview: reviewAfter } = await call(
    `${base}/review/approve-preview`,
    "POST",
    {},
    owner,
  );
  expect(reviewAfter).toEqual(reviewBefore);
  expect(reviewAfter.records).toEqual([
    expect.objectContaining({ type: "workflow-package" }),
  ]);
  const { preview: publicationAfter } = await call(
    `${base}/review/publish-preview`,
    "POST",
    {},
    owner,
  );
  expect(publicationAfter).toEqual(publicationBefore);
  expect(publicationAfter.records).toEqual([
    expect.objectContaining({ type: "workflow-package" }),
  ]);

  // The next publication B is approved and published through the real flow;
  // the failed trial on A neither blocks it nor appears as evidence.
  const second = await republish(fixture, "after-failed-trial");
  expect(second.publicationId).not.toBe(fixture.publicationId);
  for (const preview of [second.reviewPreview, second.publicationPreview]) {
    expect(
      preview.records.filter((record) => record.type === "trial-run"),
    ).toEqual([]);
    expect(preview.records).toEqual([
      expect.objectContaining({ type: "workflow-package" }),
    ]);
  }
  const readinessSecond = (
    await call(`${base}/review`, "GET", undefined, owner)
  ).readiness;
  expect(readinessSecond).toMatchObject({
    state: readinessBefore.state,
    blockers: readinessBefore.blockers,
    publication: {
      state: readinessBefore.publication.state,
      blockers: readinessBefore.publication.blockers,
      warnings: readinessBefore.publication.warnings,
    },
  });
  // The failed trial is not a requirement or evidence for the next publication.
  expect(JSON.stringify(readinessSecond)).not.toContain("trial");
}, 180_000);
