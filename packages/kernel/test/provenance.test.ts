import { expect, it } from "vitest";
import { frozenReport, reportNames } from "./fixtures/runtime-contract.js";

it.each(reportNames)(
  "projects %s history without adding an execution pin or rewriting receipts",
  async (name) => {
    const report = await frozenReport(name);
    const before = hash(report);
    const index = runProvenance(report.projection);
    expect(hash(report)).toBe(before);
    expect(runProvenance(structuredClone(report.projection))).toEqual(index);
    expect(JSON.stringify(index)).not.toContain("$RUN_ROOT");
    if (name === "completed") {
      expect(index.records.some((record) => record.kind === "decision")).toBe(
        true,
      );
      expect(index.records.some((record) => record.kind === "artifact")).toBe(
        true,
      );
      for (const receipt of report.projection.artifactReceipts)
        expect(
          index.records.some((record) =>
            record.outputs.includes(receipt.sha256),
          ),
        ).toBe(true);
    }
  },
);
import {
  canonicalHash as hash,
  evidenceId,
  provenanceIndex,
  provenanceLimits,
  runProvenance,
  type EvidenceObservation,
  type WorkflowRunReport,
} from "../src/index.js";

const key = (value: number) => evidenceId("snapshot", "scope", value);

it("rejects conflicting producers independently of replay order", () => {
  const original = observation(1);
  const replacement = { ...original, producer: hash("different") };
  const child = observation(2, 1);
  const first = provenanceIndex([original, replacement, child]);
  expect(first).toEqual(provenanceIndex([child, replacement, original]));
  expect(first.records.some((record) => record.freshness === "current")).toBe(
    false,
  );
});
function observation(value: number, ...parents: number[]): EvidenceObservation {
  return {
    id: key(value),
    subject: hash("subject"),
    producer: hash("producer"),
    createdAt: null,
    policyRevision: null,
    inputs: [],
    outputs: [hash(value)],
    execution: null,
    payload: { kind: "snapshot", complete: true },
    checks: [],
    parents: parents.map(key),
    reasons: [],
  };
}

it.each([
  "input",
  "version",
  "producer",
  "execution",
  "policy",
  "attempt",
] as const)(
  "propagates changed %s bindings only through dependent records",
  (predicate) => {
    const facts = [
      observation(1),
      observation(2, 1),
      observation(3, 2),
      observation(4),
    ];
    facts[0].checks.push({ predicate, expected: hash(1), observed: hash(1) });
    expect(
      provenanceIndex(facts).records.every(
        (entry) => entry.freshness === "current",
      ),
    ).toBe(true);
    facts[0].checks[0].observed = hash(2);
    const snapshot = structuredClone(facts);
    const index = provenanceIndex(facts);
    expect(index).toEqual(provenanceIndex([...facts].reverse()));
    expect(facts).toEqual(snapshot);
    const get = (value: number) =>
      index.records.find((entry) => entry.id === key(value))!;
    expect(get(1).affected).toEqual([key(2), key(3)].sort());
    expect(get(3)).toMatchObject({
      freshness: "stale",
      reasons: ["stale-parent"],
    });
    expect(get(4).freshness).toBe("current");
  },
);
it("fails closed on conflicting, malformed, cyclic and unavailable dependencies", () => {
  for (const facts of [
    [observation(1, 2)],
    [observation(1, 2), observation(2, 1)],
    [observation(1, 2, 2), observation(2)],
    [
      observation(1, 2),
      observation(2),
      { ...observation(2), outputs: [hash(3)] },
    ],
  ]) {
    expect(
      provenanceIndex(facts).records.find((entry) => entry.id === key(1))
        ?.freshness,
    ).not.toBe("current");
  }
  const index = provenanceIndex([
    { ...observation(1), parents: ["secret"] },
    {
      ...observation(2),
      payload: {
        kind: "snapshot",
        complete: true,
        credential: "secret",
      } as EvidenceObservation["payload"],
    },
    observation(3, 1),
  ]);
  expect(index.truncated).toBe(true);
  expect(JSON.stringify(index)).not.toContain("secret");
  expect(index.records[0].reasons).toContain("missing-parent");
  expect(index.records[0].parents).toEqual([]);
});
it("caps the graph, traversal and serialized output", () => {
  const chain = Array.from(
    { length: provenanceLimits.records + 1 },
    (_, value) => observation(value, ...(value ? [value - 1] : [])),
  );
  const index = provenanceIndex(chain.slice(0, 24));
  expect(
    index.records.find((entry) => entry.id === key(23))?.reasons,
  ).toContain("limit");
  expect(index.truncated).toBe(true);
  const huge = provenanceIndex(chain);
  expect(huge.truncated).toBe(true);
  expect(Buffer.byteLength(JSON.stringify(huge))).toBeLessThanOrEqual(
    provenanceLimits.bytes,
  );
  expect(huge.records.some((record) => record.freshness === "current")).toBe(
    false,
  );
});
it("explains a fresh visit even when the older receipt is preserved", async () => {
  const { projection } = await frozenReport("completed");
  const decision = projection.decisionReceipts[0];
  const previous = projection.visits.find(
    (visit) => visit.attemptId === decision.attemptId,
  )!;
  projection.visits.push({
    ...previous,
    attemptId: "new-attempt",
    outcomes: [],
  });
  const index = runProvenance(projection);
  expect(index.records.find((item) => item.kind === "decision")).toMatchObject({
    freshness: "stale",
    reasons: ["attempt-superseded"],
  });
  expect(
    index.records.find((item) => item.kind === "artifact")?.reasons,
  ).not.toContain("attempt-superseded");
});
it("retains native digests and excludes protected values even when selections change", () => {
  const producer = {
    runId: "local",
    nodeId: "one",
    cycleId: null,
    attemptId: "attempt",
    actionId: "collect",
    revision: 0,
  };
  const receipt = {
    producer,
    artifactId: "output",
    path: "/secret",
    size: 3,
    sha256: hash("content"),
    mtimeMs: 1,
  };
  const version = {
    producer,
    artifactId: "output",
    contentHash: hash("content"),
    id: "v1",
    receipt,
    timestamp: "2026-01-01T00:00:00.000Z",
  };
  const execution = {
    protocolHash: hash("protocol"),
    packageHash: hash("package"),
    snapshotHash: hash("snapshot"),
    nodeToStep: { one: "step" },
  };
  const verification = {
    candidateArtifacts: [{ ...version, versionId: "v1" }],
    execution,
    ...execution,
    receiptId: "verify",
    provider: "secret",
    requirementId: "check",
    status: "passed",
    scopeHash: hash("scope"),
    receiptHash: hash("verified"),
    issuedAt: version.timestamp,
    runId: "local",
    attemptId: "attempt",
    verifierSubject: "secret",
    actionId: "collect",
    evidenceHash: hash("evidence"),
  };
  const state = {
    runId: "local",
    execution,
    artifactReceipts: [receipt],
    artifactVersions: [version],
    currentArtifactVersions: { output: "v1" },
    decisionReceipts: [],
    visits: [],
    verificationReceipts: [verification],
    contentSnapshots: [],
  } as unknown as WorkflowRunReport["projection"];
  const original = structuredClone(state);
  const current = runProvenance(state);
  expect(state).toEqual(original);
  expect(current.records).toHaveLength(2);
  expect(
    current.records.every((record) => record.freshness === "current"),
  ).toBe(true);
  expect(
    current.records.find((record) => record.kind === "verification")?.outputs,
  ).toEqual([verification.receiptHash]);
  expect(JSON.stringify(current)).not.toContain("secret");
  state.currentArtifactVersions.output = "v2";
  expect(
    runProvenance(state).records.every(
      (record) => record.freshness === "stale",
    ),
  ).toBe(true);
  expect(
    runProvenance({ ...original, snapshotCompacted: true }).records.every(
      (record) => record.freshness === "unknown",
    ),
  ).toBe(true);
});
