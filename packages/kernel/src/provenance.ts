import { z } from "zod";
import { canonicalHash } from "./util.js";

export const provenanceLimits = {
  records: 128,
  parents: 16,
  depth: 16,
  bytes: 512 * 1024,
} as const;
const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const count = z.number().int().nonnegative();
const payload = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("artifact"),
    version: digest.nullable(),
    attempt: digest,
    receipt: z.boolean(),
  }),
  z.strictObject({ kind: z.literal("outcome"), attempt: digest }),
  z.strictObject({
    kind: z.literal("verification"),
    attempt: digest,
    scope: digest,
    status: z.enum(["passed", "failed", "blocked", "skipped"]),
  }),
  z.strictObject({ kind: z.literal("snapshot"), complete: z.boolean() }),
  z.strictObject({
    kind: z.literal("decision"),
    attempt: digest,
    revision: count,
  }),
  z.strictObject({ kind: z.literal("attestation"), revision: count }),
  z.strictObject({
    kind: z.literal("authoring"),
    revision: count,
    legacy: z.boolean(),
  }),
  z.strictObject({ kind: z.literal("generation"), revision: count }),
  z.strictObject({ kind: z.literal("evaluation"), passed: z.boolean() }),
  z.strictObject({ kind: z.literal("certification"), identity: digest }),
  z.strictObject({ kind: z.literal("review"), approval: digest }),
  z.strictObject({ kind: z.literal("publication"), review: digest }),
  z.strictObject({ kind: z.literal("handoff"), revision: count }),
  z.strictObject({ kind: z.literal("admission"), sources: count }),
  z.strictObject({
    kind: z.literal("audit"),
    channel: z.enum(["worker", "web", "mcp"]),
  }),
  z.strictObject({
    kind: z.literal("citation"),
    change: z.enum(["changed", "removed", "unpinned", "unchanged"]),
  }),
]);
const reason = z.enum([
  "input-changed",
  "producer-changed",
  "attempt-superseded",
  "version-changed",
  "execution-changed",
  "policy-changed",
  "invalidated",
  "incomplete",
  "missing-parent",
  "conflict",
  "cycle",
  "limit",
  "stale-parent",
]);
const predicate = z.enum([
  "input",
  "producer",
  "attempt",
  "version",
  "execution",
  "policy",
]);
const change = {
  input: "input-changed",
  producer: "producer-changed",
  attempt: "attempt-superseded",
  version: "version-changed",
  execution: "execution-changed",
  policy: "policy-changed",
} as const;
const keyList = z.array(digest).max(provenanceLimits.parents);
const evidence = z.strictObject({
  id: digest,
  subject: digest,
  producer: digest,
  payload,
  inputs: keyList,
  outputs: keyList.min(1),
  execution: digest.nullable(),
  policyRevision: digest.nullable(),
  createdAt: z
    .string()
    .max(32)
    .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/u)
    .refine((value) => Number.isFinite(Date.parse(value)))
    .nullable(),
  parents: keyList,
  checks: z
    .array(
      z.strictObject({
        predicate,
        expected: digest,
        observed: digest.nullable(),
      }),
    )
    .max(provenanceLimits.parents),
  reasons: z.array(reason).max(16),
});
export type EvidenceObservation = z.infer<typeof evidence>;
export type EvidenceKind = EvidenceObservation["payload"]["kind"];
export type EvidenceReason = z.infer<typeof reason>;
export interface EvidenceEnvelope extends EvidenceObservation {
  schemaRevision: 1;
  kind: EvidenceKind;
  summary: string;
  freshness: "current" | "stale" | "unknown";
  affected: string[];
}
export interface ProvenanceIndex {
  schemaRevision: 1;
  truncated: boolean;
  records: EvidenceEnvelope[];
}
export function evidenceId(kind: EvidenceKind, scope: unknown, key: unknown) {
  return canonicalHash([kind, scope, key]);
}
export function provenanceIndex(
  observations: readonly EvidenceObservation[],
  incomplete = false,
): ProvenanceIndex {
  const { records: limit, depth, bytes } = provenanceLimits;
  let truncated = incomplete || observations.length > limit;
  const byId = new Map<string, EvidenceObservation>();
  const children = new Map<string, Set<string>>();
  const conflicts = new Set<string>();
  for (const observation of observations.slice(0, limit)) {
    const parsed = evidence.safeParse(observation);
    if (!parsed.success) {
      truncated = true;
      if (digest.safeParse(observation?.id).success)
        conflicts.add(observation.id);
      continue;
    }
    const record = parsed.data;
    const existing = byId.get(record.id);
    if (existing) {
      conflicts.add(record.id);
      if (canonicalHash(existing) <= canonicalHash(record)) continue;
    }
    if (new Set(record.parents).size !== record.parents.length)
      conflicts.add(record.id);
    byId.set(record.id, record);
  }
  for (const record of byId.values()) {
    for (const test of record.checks)
      if (test.expected !== test.observed)
        record.reasons.push(change[test.predicate]);
    if (conflicts.has(record.id)) record.reasons.push("conflict");
    if (observations.length > limit) record.reasons.push("limit");
    for (const parent of record.parents) {
      if (!byId.has(parent)) {
        record.reasons.push("missing-parent");
        continue;
      }
      if (!children.has(parent)) children.set(parent, new Set());
      children.get(parent)!.add(record.id);
    }
    record.parents = record.parents.filter((id) => byId.has(id)).sort();
  }
  const records: EvidenceEnvelope[] = [];
  for (const id of [...byId.keys()].sort()) {
    const record = byId.get(id)!;
    const reasons = new Set(record.reasons);
    const path = new Set<string>();
    const visited = new Map<string, number>();
    function walk(node: EvidenceObservation, level: number) {
      if (path.has(node.id)) {
        reasons.add("cycle");
        return;
      }
      if (level > depth) {
        truncated = true;
        reasons.add("limit");
        return;
      }
      if ((visited.get(node.id) ?? -1) >= level) return;
      visited.set(node.id, level);
      path.add(node.id);
      if (level && node.reasons.length) reasons.add("stale-parent");
      for (const parent of node.parents) walk(byId.get(parent)!, level + 1);
      path.delete(node.id);
    }
    walk(record, 0);
    const affected = new Set<string>();
    let pending = [id];
    for (let level = 0; level < depth && pending.length; level++) {
      const next: string[] = [];
      for (const previous of pending)
        for (const child of children.get(previous) ?? []) {
          if (child === id || affected.has(child)) continue;
          affected.add(child);
          next.push(child);
        }
      pending = next;
    }
    const freshness = !reasons.size
      ? "current"
      : [...reasons].some((value) =>
            [
              "incomplete",
              "limit",
              "missing-parent",
              "cycle",
              "conflict",
            ].includes(value),
          )
        ? "unknown"
        : "stale";
    const kind = record.payload.kind;
    records.push({
      ...record,
      schemaRevision: 1,
      kind,
      summary: kind + " · " + freshness,
      freshness,
      reasons: [...reasons].sort(),
      affected: [...affected].sort(),
    });
  }
  const result = { schemaRevision: 1 as const, truncated, records };
  if (Buffer.byteLength(JSON.stringify(result)) > bytes)
    return { schemaRevision: 1, truncated: true, records: [] };
  return result;
}
