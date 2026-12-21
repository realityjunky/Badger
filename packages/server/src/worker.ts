import { pollJobs } from "./jobs.js";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { filesystemBlobStore } from "./skills/blobs.js";
import { systemClock } from "./clock.js";
import {
  ConfigurationError,
  loadConfig,
  type ServiceConfig,
} from "./config.js";
import type { Database } from "./database/database.js";
import {
  loadBundledMigrations,
  applyMigrations,
} from "./database/migrations.js";
import { openDatabase } from "./database/open.js";
import { randomIdSource } from "./ids.js";
import { createJsonLogger, silentLogger, type Logger } from "./log.js";
import { prepareStorage } from "./storage.js";
import { SourceCheckWorker } from "./workflow-source.js";
import { NotificationWorker } from "./notifications/worker.js";
import { WeComNotificationChannels } from "./notifications/long-connection.js";
import { setTimeout } from "node:timers/promises";

export interface WorkerOptions {
  database: Database;
  config: ServiceConfig;
  workerId?: string;
  logger?: Logger;
}

export function createSourceCheckWorker(
  options: WorkerOptions,
): SourceCheckWorker {
  return new SourceCheckWorker({
    database: options.database,
    config: options.config,
    blobs: filesystemBlobStore(options.config.storage.blobDirectory),
    dependencies: { clock: systemClock, ids: randomIdSource },
    workerId: options.workerId ?? `worker-${randomUUID()}`,
    logger: options.logger,
  });
}

/**
 * Runs source checks and initialization jobs, then waits for a notification or the
 * poll interval. An error is logged and the loop carries on after one wait,
 * so a database restart pauses the worker instead of ending it.
 */
export async function runSourceCheckWorker(
  options: WorkerOptions,
  signal?: AbortSignal,
): Promise<void> {
  const logger = options.logger ?? silentLogger;
  const worker = createSourceCheckWorker(options);
  await pollJobs(
    signal,
    async () => {
      const job = await worker.runOnce();
      if (!job) return false;
      logger.info({
        event:
          job.status === "queued" ? "worker.job-retry" : "worker.job-finished",
        job: job.id,
        kind: job.kind,
        workflowVersion: job.workflowVersionId,
        status: job.status,
      });
      return true;
    },
    () => worker.waitForWork(signal),
    () =>
      logger.error({
        event: "worker.error",
        error: "Workflow job processing failed. Retrying.",
      }),
  );
}

/** Notification delivery runs independently of source checks and never holds a gate open. */
export async function runNotificationWorker(
  options: WorkerOptions,
  signal?: AbortSignal,
): Promise<void> {
  const channels = new WeComNotificationChannels({
    database: options.database,
    config: options.config,
    dependencies: { clock: systemClock, ids: randomIdSource },
    logger: options.logger,
  });
  const worker = new NotificationWorker({
    database: options.database,
    config: options.config,
    dependencies: { clock: systemClock, ids: randomIdSource },
    channel: channels,
    connectionOwner: channels.connectionOwner,
    logger: options.logger,
  });
  try {
    await pollJobs(
      signal,
      async () => {
        await channels.refresh();
        await worker.routePending();
        while (!signal?.aborted && (await worker.runOnce()) !== null) {}
        return false;
      },
      () => setTimeout(1000, undefined, { signal }).catch(() => undefined),
      () =>
        options.logger?.error({
          event: "worker.notifications-error",
          error: "Notification processing failed. Retrying.",
        }),
    );
  } finally {
    await channels.close();
  }
}

export async function runServiceWorker(
  options: WorkerOptions,
  signal?: AbortSignal,
): Promise<void> {
  await Promise.all([
    runSourceCheckWorker(options, signal),
    runNotificationWorker(options, signal),
  ]);
}

/** The worker role's entry point: configure, migrate, work until signalled. */
export async function main(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): Promise<void> {
  const config = loadConfig(environment);
  // PGlite on disk serves one process, and local single-user mode's server
  // already runs the worker beside itself.
  if (config.database.kind !== "postgres")
    throw new ConfigurationError(
      "The worker role needs Postgres; local single-user mode runs it inside the server",
    );
  const logger = createJsonLogger(process.stdout);
  await prepareStorage(config.storage);
  const database = await openDatabase(config.database, {
    onConnectionLost: (error) =>
      logger.error({ event: "database.connection-lost", error: error.message }),
  });
  try {
    await applyMigrations(database, await loadBundledMigrations(), systemClock);
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    logger.info({ event: "worker.started", revision: config.revision });
    await runServiceWorker({ database, config, logger }, controller.signal);
  } finally {
    await database.close();
  }
}

const entryPoint = process.argv[1];
if (
  entryPoint !== undefined &&
  import.meta.url === pathToFileURL(entryPoint).href
) {
  main().catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "Badger worker could not start",
    );
    process.exitCode = 1;
  });
}
