import type { NotificationEvent } from "./preferences.js";
import type { NotificationRecipient, RobotMessage } from "./port.js";

const EVENT_LABELS: Record<NotificationEvent, { en: string; zh: string }> = {
  "question-assigned": {
    en: "Questions waiting for answers",
    zh: "问题等待回答",
  },
  "answer-submitted": {
    en: "Answers waiting for resolution",
    zh: "回答等待处理",
  },
  "restatement-ready": {
    en: "Restatements waiting for acknowledgement",
    zh: "重述等待确认",
  },
  "question-reopened": {
    en: "Questions waiting for attention",
    zh: "问题等待处理",
  },
  "concern-raised": {
    en: "Concerns waiting for resolution",
    zh: "专家关切等待处理",
  },
  "finding-updated": { en: "Authoring finding updated", zh: "编写问题已更新" },
  "package-published": { en: "Package published", zh: "工作流包已发布" },
  "evaluation-finished": { en: "Evaluation finished", zh: "评估已完成" },
  "job-submitted": { en: "Drafts waiting for acceptance", zh: "草稿等待验收" },
  "gate-ready": { en: "Approval waiting", zh: "等待审批" },
  "gate-invalidated": { en: "Stage approval superseded", zh: "阶段审批已失效" },
  "script-effect-review": {
    en: "Uploader script effect review pending",
    zh: "等待上传人审阅脚本影响",
  },
  "trial-submitted": {
    en: "Trial run submitted",
    zh: "已提交试运行",
  },
};

export interface NotificationItemRow {
  effect_skill_id: string | null;
  effect_source_hash: string | null;
  run_gate_id: string | null;
  run_id: string | null;
  id: string;
  workflow_id: string;
  workflow_version_id: string;
  workflow_name: string;
  kind: NotificationEvent;
  person_id: string | null;
  binding_id: string | null;
  name: string;
  wecom_user_id: string | null;
  mobile: string | null;
  mention_events: NotificationEvent[] | null;
  question_id: string | null;
  concern_id: string | null;
  gate: string;
  fact_id: string | null;
  evaluation_report_id: string | null;
  drafting_job_id: string | null;
  requester_ids: string[];
}

export function itemHref(item: NotificationItemRow): string {
  if (item.effect_skill_id !== null)
    return `/source-reviews/${encodeURIComponent(item.effect_skill_id)}/${encodeURIComponent(item.effect_source_hash!)}#source-study`;
  if (item.run_id !== null) return `/runs/${encodeURIComponent(item.run_id)}`;
  if (item.gate === "publication")
    return `/workflows/${encodeURIComponent(item.workflow_id)}/versions/${encodeURIComponent(item.workflow_version_id)}#review-publication`;
  if (item.evaluation_report_id !== null)
    return `/evaluations?workflow=${encodeURIComponent(item.workflow_id)}&version=${encodeURIComponent(item.workflow_version_id)}&report=${encodeURIComponent(item.evaluation_report_id)}`;
  if (item.gate === "generation" || item.gate === "package")
    return `/workflows/${encodeURIComponent(item.workflow_id)}/versions/${encodeURIComponent(item.workflow_version_id)}#package`;
  if (item.gate === "plan")
    return `/workflows/${encodeURIComponent(item.workflow_id)}/versions/${encodeURIComponent(item.workflow_version_id)}#plan`;
  if (item.drafting_job_id !== null)
    return `/questionnaire?workflow=${encodeURIComponent(item.workflow_id)}&version=${encodeURIComponent(item.workflow_version_id)}&panel=suggestions`;
  if (item.question_id !== null)
    return `/questionnaire/questions/${encodeURIComponent(item.question_id)}`;
  if (item.concern_id !== null)
    return `/questionnaire/concerns/${encodeURIComponent(item.concern_id)}`;
  return `/workflows/${encodeURIComponent(item.workflow_id)}/versions/${encodeURIComponent(item.workflow_version_id)}#${encodeURIComponent(item.gate)}`;
}

/** Several recipients of the same item share its exact destination. */
export function notificationHref(items: NotificationItemRow[]): string {
  const first = items[0]!;
  const href = itemHref(first);
  return items.every((item) => itemHref(item) === href)
    ? href
    : `/workflows/${encodeURIComponent(first.workflow_id)}/versions/${encodeURIComponent(first.workflow_version_id)}`;
}

export function notificationRecipients(
  items: NotificationItemRow[],
  respectPreferences = true,
): NotificationRecipient[] {
  const people = new Map<string, NotificationRecipient>();
  for (const item of items) {
    if (
      respectPreferences &&
      item.mention_events !== null &&
      !item.mention_events.includes(item.kind)
    )
      continue;
    const key = item.person_id ?? item.binding_id!;
    const person = people.get(key);
    if (person !== undefined) person.count += 1;
    else
      people.set(key, {
        personId: item.person_id,
        name: item.name,
        count: 1,
        wecomUserId: item.wecom_user_id,
        mobile: item.mobile,
      });
  }
  return [...people.values()];
}

export type RecipientMention = "userid" | "mobile" | "name";

/** A post mentions by WeCom userid, else by mobile number, else names the person only. */
export function recipientMention(
  recipient: NotificationRecipient,
): RecipientMention {
  return recipient.wecomUserId !== null
    ? "userid"
    : recipient.mobile !== null
      ? "mobile"
      : "name";
}

/**
 * What a Delivery or reminder keeps about its recipients: how each was
 * mentioned, never the userid or mobile number the chat mentioned them by.
 */
export function recordedRecipients(
  recipients: NotificationRecipient[],
  mentions = true,
) {
  return recipients.map((recipient) => ({
    personId: recipient.personId,
    name: recipient.name,
    count: recipient.count,
    mention: mentions ? recipientMention(recipient) : ("name" as const),
  }));
}

function boundedMetadata(value: string, maxBytes: number): string {
  let result = "";
  for (const character of value) {
    if (Buffer.byteLength(result + character) > maxBytes) return `${result}…`;
    result += character;
  }
  return result;
}

export function notificationMessage(input: {
  workflowNames: string[];
  events: NotificationEvent[];
  recipients: NotificationRecipient[];
  href: string;
  language: "en" | "zh";
  reminder?: boolean;
}): RobotMessage {
  const { language, recipients } = input;
  const title = boundedMetadata(
    `${input.reminder ? (language === "zh" ? "提醒 · " : "Reminder · ") : ""}${input.workflowNames.join(", ")}`,
    384,
  );
  const waiting = boundedMetadata(
    [...new Set(input.events)]
      .map((event) => EVENT_LABELS[event][language])
      .join("; "),
    384,
  );
  const lines = [title, waiting];
  const footer = input.href;
  // WeCom permits 2048 UTF-8 bytes. Keep the link, all structured mentions,
  // and full recipients in the Delivery even when display names overflow.
  for (const [index, recipient] of recipients.entries()) {
    const line = `${recipient.name
      .replace(/[\r\n]/gu, " ")
      .replace(/</gu, "〈")
      .replace(/>/gu, "〉")
      .slice(0, 80)}: ${recipient.count}`;
    if (
      Buffer.byteLength(
        [...lines, line, `+${recipients.length - index}`, footer].join("\n"),
      ) > 2048
    ) {
      lines.push(`+${recipients.length - index}`);
      break;
    }
    lines.push(line);
  }
  return {
    msgtype: "text",
    text: {
      content: [...lines, footer].join("\n"),
      mentioned_list: [
        ...new Set(
          recipients.flatMap((person) =>
            recipientMention(person) === "userid" ? [person.wecomUserId!] : [],
          ),
        ),
      ],
      mentioned_mobile_list: [
        ...new Set(
          recipients.flatMap((person) =>
            recipientMention(person) === "mobile" ? [person.mobile!] : [],
          ),
        ),
      ],
    },
  };
}
