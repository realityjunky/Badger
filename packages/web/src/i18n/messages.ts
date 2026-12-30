import type { Language } from "../preferences/model.js";
import { commonEn, commonZh } from "./common.js";
import { activityEn, activityZh } from "./activity.js";
import { adminEn, adminZh } from "./admin.js";
import { authoringEn, authoringZh } from "./authoring.js";
import { questionnaireEn, questionnaireZh } from "./questionnaire.js";
import { runsEn, runsZh } from "./runs.js";
import { skillsEn, skillsZh } from "./skills.js";
import { workflowsEn, workflowsZh } from "./workflows.js";
import { workingDossierEn, workingDossierZh } from "./workingDossier.js";
import { inboxEn, inboxZh } from "./inbox.js";
import { promptsEn, promptsZh } from "./prompts.js";
import { effectsEn, effectsZh } from "./effects.js";
import { documentationEn, documentationZh } from "./documentation.js";

/**
 * Every message the dashboard shows, keyed by a stable message ID. Records
 * keep the language they were written in; only the interface is translated.
 */
export const en = {
  ...commonEn,
  ...activityEn,
  ...adminEn,
  ...authoringEn,
  ...questionnaireEn,
  ...runsEn,
  ...skillsEn,
  ...workflowsEn,
  ...workingDossierEn,
  ...inboxEn,
  ...promptsEn,
  ...effectsEn,
  ...documentationEn,
} as const;

export type MessageId = keyof typeof en;

export const zh: Record<MessageId, string> = {
  ...commonZh,
  ...activityZh,
  ...adminZh,
  ...authoringZh,
  ...questionnaireZh,
  ...runsZh,
  ...skillsZh,
  ...workflowsZh,
  ...workingDossierZh,
  ...inboxZh,
  ...promptsZh,
  ...effectsZh,
  ...documentationZh,
};

export const catalogs: Readonly<
  Record<Language, Readonly<Record<MessageId, string>>>
> = { en, zh };

export function message(locale: Language, id: MessageId): string {
  return catalogs[locale][id];
}

/**
 * Fills `{name}` placeholders. A placeholder without a value stays visible,
 * so a missing translation is noticed rather than silently erased.
 */
export function formatMessage(
  locale: Language,
  id: MessageId,
  values: Readonly<Record<string, string | number>> = {},
): string {
  return message(locale, id).replace(
    /\{([a-zA-Z][a-zA-Z0-9]*)\}/gu,
    (whole, name: string) =>
      Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}
