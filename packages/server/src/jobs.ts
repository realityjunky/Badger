import { canonicalHash } from "@realityjunky/badger";
import { toIsoString } from "./util.js";
import { records } from "./records.js";
import type { Queryable } from "./database/database.js";
import type { ServiceDependencies } from "./dependencies.js";

const policies = {
  drafting: { leaseMs: 30 * 60_000, maxAttempts: null, backoffMs: 0 },
  workflow: { leaseMs: 60_000, maxAttempts: 3, backoffMs: 1_000 },
  delivery: { leaseMs: 30_000, maxAttempts: 5, backoffMs: 3_100 },
  rateLimit: { leaseMs: 30_000, maxAttempts: 60, backoffMs: 60_000 },
} as const;

type Queue = Exclude<keyof typeof policies, "rateLimit">;
export type JobState =
  "queued" | "running" | "submitted" | "succeeded" | "failed" | "cancelled";
export interface JobContract {
  id: string;
  kind: string;
  schemaRevision: number;
  idempotencyKey: string;
  inputHash: string;
  resultHash: string | null;
  state: JobState;
  attempt: number;
  retryPolicy: (typeof policies)[Queue];
  lease: {
    ownerId: string | null;
    claimHash: string;
    until: string;
    heartbeatAt: string | null;
  } | null;
  failure: string | null;
  cancellationReason: string | null;
}

export function jobContract(
  queue: Queue,
  row: {
    id: string;
    input_hash: string;
    result_hash: string | null;
    schema_revision: number;
    lease_until: Date | string | null;
    heartbeat_at: Date | string | null;
    error?: string | null;
  },
  kind: string,
  state: JobState,
  attempt: number,
  key: unknown,
  ownerId: string | null,
  fence: unknown,
): JobContract {
  return {
    id: row.id,
    kind,
    schemaRevision: row.schema_revision,
    idempotencyKey: canonicalHash([queue, key]),
    inputHash: row.input_hash,
    resultHash: row.result_hash,
    state,
    attempt,
    retryPolicy: { ...policies[queue] },
    lease:
      state === "running" && row.lease_until
        ? {
            ownerId,
            claimHash: canonicalHash(fence),
            until: toIsoString(row.lease_until),
            heartbeatAt: row.heartbeat_at
              ? toIsoString(row.heartbeat_at)
              : null,
          }
        : null,
    failure:
      state === "failed" || state === "queued" ? (row.error ?? null) : null,
    cancellationReason: state === "cancelled" ? (row.error ?? null) : null,
  };
}

export function leaseDeadline(
  queue: Queue,
  activity: Date,
  milliseconds: number = policies[queue].leaseMs,
) {
  if (!Number.isSafeInteger(milliseconds) || milliseconds < 1)
    throw new Error("Invalid job lease duration");
  return new Date(activity.getTime() + milliseconds);
}

export function liveLease(until: Date | string | null, now: Date) {
  return until !== null && new Date(until).getTime() > now.getTime();
}

export function retryAt(
  queue: Exclude<keyof typeof policies, "drafting">,
  failures: number,
  now: Date,
  minimumMs = 0,
) {
  const policy = policies[queue];
  if (failures >= policy.maxAttempts) return null;
  const delay =
    policy.backoffMs * (queue === "rateLimit" ? 1 : 2 ** (failures - 1));
  return new Date(now.getTime() + Math.max(delay, minimumMs));
}

export function boundedFailure(message: string) {
  return Array.from(message.slice(0, 2048).replaceAll("\u0000", ""))
    .slice(0, 1024)
    .join("");
}

export async function runLeased<Result>(
  queue: "workflow" | "delivery",
  renew: () => Promise<unknown>,
  execute: () => Promise<Result>,
  duration: number = policies[queue].leaseMs,
): Promise<Result> {
  let pending: Promise<unknown> | undefined;
  const timer = setInterval(
    () => {
      pending ??= renew()
        .catch(() => undefined)
        .finally(() => {
          pending = undefined;
        });
    },
    Math.max(1, Math.floor(duration / 3)),
  );
  timer.unref();
  try {
    return await execute();
  } finally {
    clearInterval(timer);
    await pending;
  }
}

export async function jobActivity(
  tx: Queryable,
  deps: ServiceDependencies,
  contract: JobContract,
  workerId: string | null,
  reason: string | null = null,
) {
  await records(tx, deps).audit({
    actor: { personId: null, credential: { kind: "worker", id: workerId } },
    channel: "worker",
    action: `job.${contract.state}`,
    target: { type: "job", id: contract.id, label: contract.kind },
    before: { revision: contract.attempt || null, hash: contract.inputHash },
    after: {
      revision: contract.attempt || null,
      hash: contract.resultHash ?? contract.inputHash,
    },
    reason,
    requestId: contract.idempotencyKey,
  });
}

export async function pollJobs(
  signal: AbortSignal | undefined,
  cycle: () => Promise<boolean>,
  wait: () => Promise<void>,
  failed: (error: unknown) => void,
) {
  while (!signal?.aborted) {
    try {
      if (await cycle()) continue;
    } catch (error) {
      failed(error);
    }
    if (!signal?.aborted) await wait();
  }
}
