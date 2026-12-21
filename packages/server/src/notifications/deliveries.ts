import { jobContract } from "../jobs.js";
import type { Queryable } from "../database/database.js";
import { toIsoString } from "../util.js";
import type { ChannelScope } from "./channels.js";
import type { RecipientMention } from "./messages.js";
import type { RobotMessage } from "./port.js";

export interface DeliveryJob {
  id: string;
  schema_revision: number;
  action_id: string | null;
  lease_until: string | Date | null;
  heartbeat_at: string | Date | null;
  claim_id: string | null;
  error: string | null;
  input_hash: string;
  result_hash: string | null;
  robot_key: string;
  status: "queued" | "retry" | "sending" | "sent" | "failed" | "cancelled";
  attempts: number;
}

export function deliveryContract(row: DeliveryJob) {
  return jobContract(
    "delivery",
    row,
    "notification-delivery",
    row.status === "retry"
      ? "queued"
      : row.status === "sent"
        ? "succeeded"
        : row.status === "sending"
          ? "running"
          : row.status,
    row.attempts,
    row.action_id ? [row.action_id, row.robot_key] : row.id,
    null,
    row.claim_id,
  );
}

interface DeliveryRow extends DeliveryJob {
  robot_label: string;
  recipients: { name: string; count: number; mention: RecipientMention }[];
  content: RobotMessage;
  created_at: Date | string;
  sent_at: Date | string | null;
}

/**
 * The newest 100 Deliveries of a workflow, or of a Group's default robot.
 * Each shows its recipients' names, counts, and how the post mentioned them,
 * and the posted text, but never the userids or mobile numbers the post's
 * mention lists carried.
 */
export async function readDeliveryLog(tx: Queryable, scope: ChannelScope) {
  const rows = await tx.query<DeliveryRow>(
    `select id, schema_revision, action_id, lease_until, heartbeat_at, claim_id, robot_key, input_hash, result_hash, robot_label, recipients, content, status, attempts, error, created_at, sent_at
    from notification_deliveries where person_id is null and ${scope.type === "group" ? "group_id" : "workflow_id"} = $1
    order by created_at desc, id desc limit 100`,
    [scope.id],
  );
  return rows.rows.map((row) => ({
    id: row.id,
    contract: deliveryContract(row),
    robotLabel: row.robot_label,
    recipients: row.recipients.map(({ name, count, mention }) => ({
      name,
      count,
      mention,
    })),
    content: {
      msgtype: row.content.msgtype,
      text: { content: row.content.text.content },
    },
    status: row.status,
    attempts: row.attempts,
    error: row.error,
    createdAt: toIsoString(row.created_at),
    sentAt: row.sent_at === null ? null : toIsoString(row.sent_at),
  }));
}
