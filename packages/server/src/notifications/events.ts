import type { Queryable } from "../database/database.js";
import type { ServiceDependencies } from "../dependencies.js";
import type { ServiceConfig } from "../config.js";
import { workflowChannel, type ChannelRow } from "./channels.js";
import {
  notificationHref,
  notificationMessage,
  notificationRecipients,
  recordedRecipients,
  type NotificationItemRow,
} from "./messages.js";
import type { NotificationEvent } from "./preferences.js";
import { eligibleNotificationItems } from "./eligibility.js";
import { queuePersonalPosts } from "./personal-routing.js";

// Posts never carry an email address, so a pending invitation stays unnamed.
export const NOTIFICATION_ITEM_SELECT = `select i.id, i.workflow_version_id, v.workflow_id, w.name as workflow_name,
  i.kind, coalesce(i.person_id, b.person_id) as person_id, i.binding_id,
  coalesce(p.display_name, 'Invited person') as name,
  prefs.wecom_user_id, prefs.mobile, prefs.mention_events, i.question_id, i.concern_id, i.gate, i.fact_id, i.drafting_job_id, i.evaluation_report_id, i.run_gate_id, rg.run_id,
  i.effect_skill_id, i.effect_source_hash,
  array(select distinct a.actor_person_id from audit_events a where a.notification_action_id = i.notification_action_id and a.actor_person_id is not null) as requester_ids
  from inbox_items i join workflow_versions v on v.id = i.workflow_version_id
  join workflows w on w.id = v.workflow_id left join role_bindings b on b.id = i.binding_id
  left join people p on p.id = coalesce(i.person_id, b.person_id)
  left join person_notification_preferences prefs on prefs.person_id = p.id
  left join run_gates rg on rg.id=i.run_gate_id`;

/** Routes one committed action atomically. Its many inbox inserts become one post per chat. */
export async function routeNotificationAction(
  tx: Queryable,
  deps: ServiceDependencies,
  config: ServiceConfig,
): Promise<boolean> {
  const action = (
    await tx.query<{ id: string }>(
      "select id from notification_actions where processed_at is null order by position limit 1 for update",
    )
  ).rows[0];
  if (action === undefined) return false;
  const items = await eligibleNotificationItems(
    tx,
    config,
    (
      await tx.query<NotificationItemRow>(
        `${NOTIFICATION_ITEM_SELECT}
    where i.notification_action_id = $1 and i.state <> 'done' order by w.id, i.id`,
        [action.id],
      )
    ).rows,
  );
  const chats = new Map<
    string,
    { channel: ChannelRow; items: NotificationItemRow[] }
  >();
  await queuePersonalPosts(tx, deps, config, items, action.id);
  for (const workflowId of new Set(items.map((item) => item.workflow_id))) {
    const channel = await workflowChannel(tx, workflowId);
    if (channel === undefined) continue;
    const chat = chats.get(channel.robot_key) ?? { channel, items: [] };
    chat.items.push(...items.filter((item) => item.workflow_id === workflowId));
    chats.set(channel.robot_key, chat);
  }
  // Without BADGER_PUBLIC_URL the link stays relative. The post is queued all
  // the same: no worker sends it unlinked, and failing it keeps it visible.
  for (const { channel, items: records } of chats.values()) {
    const recipients = notificationRecipients(records);
    if (recipients.length === 0) continue;
    const first = records[0]!;
    const href = notificationHref(records);
    const content = notificationMessage({
      workflowNames: [...new Set(records.map((item) => item.workflow_name))],
      events: records.map((item) => item.kind),
      recipients,
      href: `${config.notifications.publicUrl ?? ""}${href}`,
      language: channel.language,
    });
    await tx.query(
      `insert into notification_deliveries (id, workflow_id, group_id, channel_id, robot_key, robot_label, target_ciphertext,
      recipients, content, available_at, created_at, action_id, item_ids, language, transport, bot_key) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11,$12,$13,$14,$15) on conflict do nothing`,
      [
        deps.ids.next(),
        first.workflow_id,
        channel.group_id,
        channel.id,
        channel.robot_key,
        channel.label,
        channel.target_ciphertext,
        JSON.stringify(
          recordedRecipients(recipients, channel.transport === "webhook"),
        ),
        JSON.stringify(content),
        deps.clock.now(),
        action.id,
        records.map((item) => item.id),
        channel.language,
        channel.transport,
        channel.bot_key,
      ],
    );
  }
  await tx.query(
    "update notification_actions set processed_at = $2 where id = $1",
    [action.id, deps.clock.now()],
  );
  return true;
}
