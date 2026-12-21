import { tokenRoles } from "./fixtures/token-roles.js";
import { afterEach, expect, it } from "vitest";
import type { TestService } from "../src/testing/index.js";
import { assembledFixture } from "./fixtures/evaluations.js";
import {
  admin,
  engineer,
  owner,
  startPlanningService,
} from "./fixtures/planning.js";

const operator = { subject: "operator", email: "operator@example.com" };
let service: TestService;
afterEach(async () => service?.close());

async function fixture() {
  service = await startPlanningService();
  const value = await assembledFixture(service);
  await value.call(
    "/bindings",
    "POST",
    {
      scopeType: "workflow",
      scopeId: value.workflow.id,
      email: operator.email,
      role: "Operator",
    },
    admin,
    201,
  );
  return value;
}

it("shows composite readiness for the current assembled hash and requires a passing evaluation before human review", async () => {
  const { call, base, assembled, secret } = await fixture();
  const view = await call(`${base}/review`, "GET", undefined, owner);
  expect(view.canPublish).toBe(true);
  expect(view).not.toHaveProperty("canReview");
  expect(view).not.toHaveProperty("requiresOverride");
  expect(view).not.toHaveProperty("canOverride");
  expect(view.currentPackageHash).toBe(assembled.packageHash);
  expect(view.readiness).toMatchObject({
    state: "blocked",
    authoring: { state: "ready" },
    runtime: { state: "blocked" },
    publication: { state: "blocked" },
  });
  expect(view.readiness.hashes.package).toBe(assembled.packageHash);
  await call(`${base}/review/approve-preview`, "POST", {}, owner, 409);
  await call(`${base}/review/approve-preview`, "POST", {}, engineer, 403);
  await call(`${base}/review/publish-preview`, "POST", {}, engineer, 403);
  const { secret: ownerToken } = await call(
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
  for (const action of ["approve", "publish"])
    await call(
      `${base}/review/${action}-preview`,
      "POST",
      {},
      owner,
      403,
      ownerToken,
    );
  await call(
    `${base}/review/approve-preview`,
    "POST",
    {},
    engineer,
    403,
    secret,
  );
});

// This path certifies the package twice, before and after approval.
it("lets the same Workflow owner approve and publish, and exposes immutable published bytes to authorized Operators", async () => {
  const { call, base, assembled, workflow, approve, secret } = await fixture();
  const authoringBefore = await call(`${base}/package`);
  await call(
    `${base}/evaluations`,
    "POST",
    {
      confirmed: true,
      packageHash: assembled.packageHash,
      requestId: "evaluate-review",
    },
    engineer,
    202,
  );
  expect((await service.worker().runOnce())?.status).toBe("succeeded");
  const ready = await call(`${base}/review`, "GET", undefined, owner);
  expect(ready.readiness.state).toBe("reviewable");
  await call(`${base}/review/approve-preview`, "POST", {}, engineer, 403);
  await call(`${base}/review/publish-preview`, "POST", {}, owner, 409);
  const { preview } = await call(
    `${base}/review/approve-preview`,
    "POST",
    {},
    owner,
  );
  const decision = {
    confirmed: true,
    confirmationHash: preview.confirmationHash,
    requestId: "approve-package",
  };
  await call(
    `${base}/review/approve`,
    "POST",
    { ...decision, confirmed: false },
    owner,
    400,
  );
  const approval = await call(
    `${base}/review/approve`,
    "POST",
    decision,
    owner,
  );
  expect(approval.confirmation.boundHashes.package).toBe(assembled.packageHash);
  expect(
    (await call(`${base}/review`, "GET", undefined, owner)).readiness.state,
  ).toBe("publishable");
  expect(
    (await call("/me/inbox", "GET", undefined, owner)).items,
  ).toContainEqual(
    expect.objectContaining({
      gate: "publication",
      kind: "gate-ready",
      href: `${base}#review-publication`,
    }),
  );
  await call(
    `${base}/evaluations`,
    "POST",
    {
      confirmed: true,
      packageHash: assembled.packageHash,
      requestId: "evaluate-approved-again",
    },
    engineer,
    202,
  );
  await service.worker().runOnce();
  expect(await call(`${base}/review`, "GET", undefined, owner)).toMatchObject({
    readiness: { state: "publishable" },
    passingReportId: ready.passingReportId,
  });
  await call(`${base}/review/publish-preview`, "POST", {}, operator, 403);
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
      requestId: "publish-package",
    },
    owner,
  );
  expect(
    (await call("/me/inbox", "GET", undefined, engineer)).items,
  ).toContainEqual(
    expect.objectContaining({
      kind: "package-published",
      href: `${base}#review-publication`,
    }),
  );
  const lineage = (await call(`${base}/review`, "GET", undefined, owner))
    .provenance;
  expect(lineage.truncated).toBe(false);
  expect(lineage.records.map((entry: { kind: string }) => entry.kind)).toEqual(
    expect.arrayContaining([
      "generation",
      "authoring",
      "evaluation",
      "review",
      "attestation",
      "publication",
    ]),
  );
  const release = lineage.records.find(
    (entry: { kind: string }) => entry.kind === "publication",
  );
  expect(release.outputs).toEqual([assembled.packageHash]);
  expect(release.parents).toHaveLength(2);
  expect(release.freshness).toBe("current");
  expect(JSON.stringify(lineage)).not.toContain(secret);
  expect(
    (await call(`${base}/review`, "GET", undefined, owner)).provenance,
  ).toEqual(lineage);
  const route = `/workflows/${workflow.id}/publications`;
  const list = await call(route, "GET", undefined, operator);
  expect(list.publications).toHaveLength(1);
  expect(list.publications[0]).toMatchObject({
    id: published.confirmation.id,
    packageHash: assembled.packageHash,
    reviewId: approval.confirmation.id,
  });
  const bytes = await call(
    `${route}/${published.confirmation.id}/package`,
    "GET",
    undefined,
    operator,
  );
  expect(bytes.snapshot.packageHash).toBe(assembled.packageHash);
  expect(bytes.publication.runtimeCompatibility).toMatchObject({
    runtimeContractVersion: 1,
    packageSchemaVersion: 1,
    protocolSchemaVersion: 1,
    compatibilityPolicy: "pinned-v1",
  });
  expect(publication.runtimeCompatibility).toEqual(
    bytes.publication.runtimeCompatibility,
  );
  expect(bytes.snapshot.inventory).toEqual(
    (await call(`${base}/package`)).package.files,
  );
  expect(
    Buffer.from(
      bytes.snapshot.files.find((f: { path: string }) => f.path === "SKILL.md")
        .content,
      "base64",
    ).toString(),
  ).toContain("report");
  const { secret: operatorToken } = await call(
    "/me/tokens",
    "POST",
    {
      workflowRoles: await tokenRoles(service, operator),
      name: "Operator",
      scopes: ["operator"],
    },
    operator,
    201,
  );
  expect(
    await call(
      `${route}/${published.confirmation.id}/package`,
      "GET",
      undefined,
      operator,
      200,
      operatorToken,
    ),
  ).toEqual(bytes);
  await call(
    `${route}/${published.confirmation.id}/package?packageHash=${"0".repeat(64)}`,
    "GET",
    undefined,
    operator,
    409,
    operatorToken,
  );
  expect(
    (await call(route, "GET", undefined, engineer, 200, secret)).publications,
  ).toHaveLength(1);
  expect(
    (
      await call(
        "/publications",
        "GET",
        undefined,
        operator,
        200,
        operatorToken,
      )
    ).workflows,
  ).toEqual([
    expect.objectContaining({
      id: workflow.id,
      publications: [
        expect.objectContaining({ id: published.confirmation.id }),
      ],
    }),
  ]);
  expect(
    (await call("/publications", "GET", undefined, { subject: "outsider" }))
      .workflows,
  ).toEqual([]);
  await call(route, "GET", undefined, { subject: "outsider" }, 403);
  const { secret: unscoped } = await call(
    "/me/tokens",
    "POST",
    {
      workflowRoles: await tokenRoles(service, operator),
      name: "No Operator scope",
      scopes: ["expert"],
    },
    operator,
    201,
  );
  await call(route, "GET", undefined, operator, 403, unscoped);
  await call(
    `${base}/review/approve`,
    "POST",
    decision,
    operator,
    403,
    operatorToken,
  );
  const audit = await call(
    "/audit-events?action=workflow_package.published",
    "GET",
    undefined,
    admin,
  );
  expect(audit.events).toHaveLength(1);
  expect((await call(`${base}/package`)).currentStateHash).toBe(
    authoringBefore.currentStateHash,
  );
  const { confirmation: generation } = await approve("generation");
  await call(
    `${base}/package/generate`,
    "POST",
    {
      confirmed: true,
      confirmationHash: generation.confirmationHash,
      stateHash: authoringBefore.currentStateHash,
      requestId: "regenerate-published",
    },
    engineer,
    202,
  );
  await service.worker().runOnce();
  expect(
    (await call(`${base}/review`, "GET", undefined, owner)).readiness.state,
  ).toBe("blocked");
  await call(
    `${base}/review/approve`,
    "POST",
    { ...decision, requestId: "stale-approval" },
    owner,
    409,
  );
  await call(
    `${base}/review/publish`,
    "POST",
    {
      confirmed: true,
      confirmationHash: publication.confirmationHash,
      requestId: "stale-publication",
    },
    owner,
    409,
  );
  expect(await call(`${base}/review/approve`, "POST", decision, owner)).toEqual(
    approval,
  );
  expect(
    await call(
      `${base}/review/publish`,
      "POST",
      {
        confirmed: true,
        confirmationHash: publication.confirmationHash,
        requestId: "publish-package",
      },
      owner,
    ),
  ).toEqual(published);
  expect(
    (await call(`${base}/review`, "GET", undefined, owner)).reviews[0]
      .invalidatedAt,
  ).not.toBeNull();
  expect(
    await call(
      `${route}/${published.confirmation.id}/package`,
      "GET",
      undefined,
      operator,
    ),
  ).toEqual(bytes);
  expect(
    (await call(route, "GET", undefined, operator)).publications,
  ).toHaveLength(1);
  await call(`${base}/review/approve-preview`, "POST", {}, engineer, 403);
}, 90_000);

it.each(["Workflow owner", "Administrator"])(
  "allows a %s who accepted Authoring output to sign off, and rolls back approval and publication without changing Authoring state",
  async (role) => {
    const { call, base, assembled, workflow } = await fixture();
    await call(
      `${base}/evaluations`,
      "POST",
      {
        confirmed: true,
        packageHash: assembled.packageHash,
        requestId: "evaluate-owner-sign-off",
      },
      engineer,
      202,
    );
    await service.worker().runOnce();
    const stateHash = (await call(`${base}/package`)).currentStateHash;
    await call(
      "/bindings",
      "POST",
      {
        scopeType: role === "Administrator" ? "organization" : "workflow",
        scopeId: role === "Administrator" ? null : workflow.id,
        email: engineer.email,
        role,
      },
      admin,
      201,
    );
    await call(
      `${base}/review/approve-preview`,
      "POST",
      { overrideReason: "Legacy independence override" },
      engineer,
      400,
    );
    const { preview } = await call(
      `${base}/review/approve-preview`,
      "POST",
      {},
      engineer,
    );
    const input = {
      confirmed: true,
      confirmationHash: preview.confirmationHash,
      requestId: "owner-author-review",
    };
    await call(`${base}/review/approve`, "POST", input, owner, 409);
    const beforeFailure = (await call(`${base}/review`)).provenance;
    service.failNextTransaction("40001", "outbox");
    await call(`${base}/review/approve`, "POST", input, engineer, 503);
    const before = await call(`${base}/review`);
    expect(before.provenance).toStrictEqual(beforeFailure);
    expect(before.reviews).toEqual([]);
    expect(before.readiness.state).toBe("reviewable");
    await call(`${base}/review/approve`, "POST", input, engineer);
    const approved = await call(`${base}/review`);
    expect(approved.reviews[0]).toMatchObject({
      reviewerName: "engineer",
      overrideReason: null,
    });
    const events = await call(
      "/audit-events?action=workflow_package.approved",
      "GET",
      undefined,
      admin,
    );
    expect(events.events).toHaveLength(1);
    expect(events.events[0]).toMatchObject({
      reason:
        "Workflow owner or Administrator approved this exact package hash",
      credentialKind: "session",
      channel: "web",
    });
    const { preview: publication } = await call(
      `${base}/review/publish-preview`,
      "POST",
      {},
      engineer,
    );
    const publicationInput = {
      confirmed: true,
      confirmationHash: publication.confirmationHash,
      requestId: "owner-author-publication",
    };
    const beforePublish = (await call(`${base}/review`)).provenance;
    service.failNextTransaction("40P01", "outbox");
    await call(
      `${base}/review/publish`,
      "POST",
      publicationInput,
      engineer,
      503,
    );
    expect(
      (
        await call(
          `/workflows/${workflow.id}/publications`,
          "GET",
          undefined,
          operator,
        )
      ).publications,
    ).toEqual([]);
    expect((await call(`${base}/review`)).provenance).toStrictEqual(
      beforePublish,
    );
    expect((await call(`${base}/review`)).readiness.state).toBe("publishable");
    const published = await call(
      `${base}/review/publish`,
      "POST",
      publicationInput,
      engineer,
    );
    expect(
      (
        await call(
          `/workflows/${workflow.id}/publications`,
          "GET",
          undefined,
          operator,
        )
      ).publications[0].id,
    ).toBe(published.confirmation.id);
    expect((await call(`${base}/package`)).currentStateHash).toBe(stateHash);
  },
  60_000,
);
