import {
  jobActivity,
  leaseDeadline,
  retryAt,
  runLeased,
  boundedFailure,
  liveLease,
} from "../jobs.js";
import { deliveryContract, type DeliveryJob } from "./deliveries.js";
import type { Database } from "../database/database.js";
import type { ServiceDependencies } from "../dependencies.js";
import type { ServiceConfig } from "../config.js";
import {
  routeNotificationAction,
  NOTIFICATION_ITEM_SELECT,
  notificationRecipients,
  notificationHref,
  type NotificationItemRow,
} from "./events.js";
import type { Logger } from "../log.js";
import { missingNotificationSettings } from "./channels.js";
import type {
  NotificationChannel,
  NotificationTarget,
  RobotMessage,
} from "./port.js";
import { decryptTarget } from "./secrets.js";
import { eligibleNotificationItems } from "./eligibility.js";
import { notificationMessage, recordedRecipients } from "./messages.js";
import { personalRoutes } from "./personal-routing.js";
import type { PersonalRobotRow } from "./robots.js";

import { observe } from "@realityjunky/badger/telemetry";
interface DeliveryClaim extends DeliveryJob {
  created_at: Date | string;
  lease_until: string | Date | null;
  target_ciphertext: string;
  transport: NotificationTarget["transport"];
  bot_key: string | null;
  personal_robot_id: string | null;
  person_id: string | null;
  content: RobotMessage;
  rate_limited_attempts: number;
  claim_id: string;
  item_ids: string[];
  language: "en" | "zh";
  reminder: boolean;
}

/** A post to send, or one this worker's settings leave unusable. */
type Claim =
  | { kind: "send"; delivery: DeliveryClaim; target: NotificationTarget }
  | { kind: "unusable"; id: string; error: string }
  | null;

/** WeCom allows a group robot about 20 posts a minute. */
const PACE_MILLISECONDS = 3100;
/** A rate-limited robot waits until its one-minute window has surely reset. */
const RATE_LIMIT_WINDOW_MILLISECONDS = 60_000;
/** Durable claims and webhook-wide reservations are shared by all worker processes. */
export class NotificationWorker {
  constructor(
    private readonly options: {
      database: Database;
      dependencies: ServiceDependencies;
      config: ServiceConfig;
      channel: NotificationChannel;
      connectionOwner?: string;
      logger?: Logger;
    },
  ) {}

  async routePending(): Promise<void> {
    for (let count = 0; count < 100; count++) {
      if (
        !(await this.options.database.transaction((tx) =>
          routeNotificationAction(
            tx,
            this.options.dependencies,
            this.options.config,
          ),
        ))
      )
        break;
    }
  }

  async runOnce(): Promise<string | null> {
    const { database, dependencies: deps, config, channel } = this.options;
    const missing = missingNotificationSettings(config);
    const claim = await database.transaction(async (tx): Promise<Claim> => {
      const now = deps.clock.now();
      const pending = (
        await tx.query<DeliveryClaim & { robot_key: string }>(
          `select d.* from notification_deliveries d
        left join notification_robots r on r.robot_key = coalesce(d.bot_key, d.robot_key)
        where ((d.status in ('queued', 'retry') and d.available_at <= $1)
          or (d.status = 'sending' and d.lease_until <= $1))
          and (d.action_id is null or not exists (
            select 1 from notification_deliveries prior where prior.robot_key=d.robot_key
              and prior.action_id is not null and prior.position<d.position
              and prior.status in ('queued','retry','sending')
          ))
          and (r.robot_key is null or r.available_at <= $1)
          and (d.transport = 'webhook' or $3::boolean or exists (
            select 1 from notification_bot_leases b where b.bot_key = d.bot_key
              and b.holder = $2 and b.lease_until > $1
          ))
        order by d.position limit 1 for update of d skip locked`,
          [now, this.options.connectionOwner ?? null, missing.length > 0],
        )
      ).rows[0];
      if (pending === undefined) return null;
      const finishPending = async (
        status: "cancelled" | "failed" | "retry",
        error: string | null,
        retry?: Date,
      ) => {
        const row = (
          await tx.query<DeliveryJob>(
            `update notification_deliveries set status=$2,error=$3,available_at=coalesce($4,available_at),
           attempts=attempts+$5,claim_id=null,lease_until=null where id=$1 returning *`,
            [
              pending.id,
              status,
              error,
              retry ?? null,
              retry !== undefined ? 1 : 0,
            ],
          )
        ).rows[0]!;
        await jobActivity(
          tx,
          deps,
          deliveryContract(row),
          this.options.connectionOwner ?? null,
          error,
        );
      };
      if (
        pending.status === "sending" &&
        !retryAt(
          "delivery",
          pending.attempts - pending.rate_limited_attempts,
          now,
        )
      ) {
        const error = "Delivery lease expired on the final attempt";
        await finishPending("failed", error);
        return { kind: "unusable", id: pending.id, error };
      }
      if (pending.person_id !== null) {
        const robot = (
          await tx.query<PersonalRobotRow>(
            "select r.* from personal_robots r join people p on p.id=r.person_id where r.id=$1 and r.person_id=$2 and r.enabled and not r.suspended and r.verified_at is not null and p.status='active'",
            [pending.personal_robot_id, pending.person_id],
          )
        ).rows[0];
        if (robot === undefined || robot.robot_key !== pending.robot_key) {
          await finishPending("cancelled", null);
          return null;
        }
        pending.target_ciphertext = robot.target_ciphertext;
      }
      // A worker that cannot link or read a post says so where the owner
      // looks, instead of leaving the post queued or dropping it unseen. It
      // counts as a failed attempt, so a worker with its settings can still
      // send the post before the last one.
      let unusable =
        missing.length > 0 ? `Worker lacks ${missing.join(" and ")}` : null;
      let target: NotificationTarget | undefined;
      if (unusable === null)
        try {
          target = decryptTarget(
            pending.target_ciphertext,
            pending.transport,
            config.notifications.encryptionKey!,
          );
        } catch {
          unusable =
            "Worker cannot decrypt the robot with its BADGER_NOTIFICATION_KEY";
        }
      if (unusable !== null) {
        const next = retryAt(
          "delivery",
          pending.attempts + 1 - pending.rate_limited_attempts,
          now,
        );
        await finishPending(next ? "retry" : "failed", unusable, next ?? now);
        return { kind: "unusable", id: pending.id, error: unusable };
      }
      if (pending.item_ids.length > 0) {
        let records = await eligibleNotificationItems(
          tx,
          config,
          (
            await tx.query<NotificationItemRow>(
              `${NOTIFICATION_ITEM_SELECT} where i.id = any($1::text[]) and i.state <> 'done' order by i.id`,
              [pending.item_ids],
            )
          ).rows,
        );
        if (pending.person_id !== null)
          records =
            (
              await personalRoutes(
                tx,
                records.filter((item) => item.person_id === pending.person_id),
              )
            ).get(pending.personal_robot_id!)?.items ?? [];
        const recipients = notificationRecipients(records);
        if (recipients.length === 0) {
          await finishPending("cancelled", null);
          return null;
        }
        const href = notificationHref(records);
        const content = notificationMessage({
          workflowNames: [
            ...new Set(records.map((item) => item.workflow_name)),
          ],
          events: records.map((item) => item.kind),
          recipients,
          href: `${config.notifications.publicUrl}${href}`,
          language: pending.language,
          reminder: pending.reminder,
        });
        await tx.query(
          "update notification_deliveries set recipients = $2, content = $3 where id = $1",
          [
            pending.id,
            JSON.stringify(
              recordedRecipients(recipients, pending.transport === "webhook"),
            ),
            JSON.stringify(content),
          ],
        );
      }
      await tx.query(
        "insert into notification_robots (robot_key, available_at) values ($1,$2) on conflict do nothing",
        [pending.bot_key ?? pending.robot_key, now],
      );
      const reservation = await tx.query(
        `update notification_robots set available_at = $3 where robot_key = $1 and available_at <= $2 returning robot_key`,
        [
          pending.bot_key ?? pending.robot_key,
          now,
          new Date(now.getTime() + PACE_MILLISECONDS),
        ],
      );
      if (reservation.rows.length === 0) return null;
      const claimId = deps.ids.next();
      const delivery = (
        await tx.query<DeliveryClaim>(
          `update notification_deliveries set status = 'sending', attempts = attempts + 1,
        lease_until = $2, claim_id = $3, heartbeat_at=$4 where id = $1 returning *`,
          [pending.id, leaseDeadline("delivery", now), claimId, now],
        )
      ).rows[0]!;
      await jobActivity(
        tx,
        deps,
        deliveryContract(delivery),
        this.options.connectionOwner ?? null,
      );
      return { kind: "send", delivery, target: target! };
    });
    if (claim === null) return null;
    if (claim.kind === "unusable") {
      this.options.logger?.error({
        event: "worker.notification-settings",
        delivery: claim.id,
        error: claim.error,
      });
      return claim.id;
    }
    const { delivery, target } = claim;
    const start = performance.now();
    const signal = {
      area: "outbox" as const,
      delivery: delivery.id,
      attempt: delivery.attempts,
      ageMs:
        deps.clock.now().getTime() - new Date(delivery.created_at).getTime(),
    };
    observe({ ...signal, outcome: "attempt" });
    let result;
    try {
      result = await runLeased(
        "delivery",
        () => {
          const now = deps.clock.now();
          return database.query(
            `update notification_deliveries set heartbeat_at=$3,lease_until=$4
          where id=$1 and claim_id=$2 and status='sending' and lease_until>$3`,
            [
              delivery.id,
              delivery.claim_id,
              now,
              leaseDeadline("delivery", now),
            ],
          );
        },
        () =>
          channel.post(
            target,
            delivery.content,
            deliveryContract(delivery).idempotencyKey,
          ),
      );
    } catch {
      result = { ok: false as const, error: "Notification channel failed" };
    }
    const disposition = await database.transaction(async (tx) => {
      const current = (
        await tx.query<DeliveryClaim>(
          "select * from notification_deliveries where id=$1 for update",
          [delivery.id],
        )
      ).rows[0];
      const now = deps.clock.now();
      if (
        !current ||
        current.status !== "sending" ||
        current.claim_id !== delivery.claim_id ||
        current.input_hash !== delivery.input_hash ||
        !liveLease(current.lease_until, now)
      )
        return;
      const limited = !result.ok && result.rateLimited === true;
      const rateAttempts = delivery.rate_limited_attempts + (limited ? 1 : 0);
      const minimum = result.ok
        ? 0
        : Math.max(
            0,
            Math.min(86_400_000, Math.ceil(result.retryAfterMilliseconds || 0)),
          );
      const next = result.ok
        ? null
        : retryAt(
            limited ? "rateLimit" : "delivery",
            limited ? rateAttempts : delivery.attempts - rateAttempts,
            now,
            minimum,
          );
      if (limited)
        await tx.query(
          "update notification_robots set available_at = greatest(available_at, $2) where robot_key = $1",
          [
            delivery.bot_key ?? delivery.robot_key,
            next ??
              new Date(
                now.getTime() +
                  Math.max(RATE_LIMIT_WINDOW_MILLISECONDS, minimum),
              ),
          ],
        );
      const failure = result.ok ? null : boundedFailure(result.error);
      const updated = (
        await tx.query<DeliveryJob>(
          `update notification_deliveries set status=$2,error=$3,available_at=$4,sent_at=$5,
        rate_limited_attempts=$6,lease_until=null,claim_id=null where id=$1 returning *`,
          [
            delivery.id,
            result.ok ? "sent" : next ? "retry" : "failed",
            failure,
            next ?? now,
            result.ok ? now : null,
            rateAttempts,
          ],
        )
      ).rows[0]!;
      await jobActivity(
        tx,
        deps,
        deliveryContract(updated),
        this.options.connectionOwner ?? null,
        failure,
      );
      return updated.status;
    });
    observe({
      ...signal,
      durationMs: performance.now() - start,
      outcome: !disposition
        ? "stale"
        : disposition === "sent"
          ? "accepted"
          : disposition === "retry"
            ? "retry"
            : "failed",
    });
    return delivery.id;
  }
}
