import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  catalogs,
  formatMessage,
  message,
  type MessageId,
} from "../src/i18n/catalog.js";
import { en as messageEn, zh as messageZh } from "../src/i18n/messages.js";
import { commonEn, commonZh } from "../src/i18n/common.js";
import { activityEn, activityZh } from "../src/i18n/activity.js";
import { adminEn, adminZh } from "../src/i18n/admin.js";
import { authoringEn, authoringZh } from "../src/i18n/authoring.js";
import { questionnaireEn, questionnaireZh } from "../src/i18n/questionnaire.js";
import { runsEn, runsZh } from "../src/i18n/runs.js";
import { skillsEn, skillsZh } from "../src/i18n/skills.js";
import { workflowsEn, workflowsZh } from "../src/i18n/workflows.js";
import {
  workingDossierEn,
  workingDossierZh,
} from "../src/i18n/workingDossier.js";
import { inboxEn, inboxZh } from "../src/i18n/inbox.js";
import { promptsEn, promptsZh } from "../src/i18n/prompts.js";
import { effectsEn, effectsZh } from "../src/i18n/effects.js";
import { documentationEn, documentationZh } from "../src/i18n/documentation.js";

const snapshot = JSON.parse(
  readFileSync(
    new URL("./fixtures/i18n-catalog-snapshot.json", import.meta.url),
    "utf8",
  ),
) as { en: Record<string, string>; zh: Record<string, string> };

const messageModules: [
  name: string,
  en: Record<string, string>,
  zh: Record<string, string>,
][] = [
  ["common", commonEn, commonZh],
  ["activity", activityEn, activityZh],
  ["admin", adminEn, adminZh],
  ["authoring", authoringEn, authoringZh],
  ["questionnaire", questionnaireEn, questionnaireZh],
  ["runs", runsEn, runsZh],
  ["skills", skillsEn, skillsZh],
  ["workflows", workflowsEn, workflowsZh],
  ["workingDossier", workingDossierEn, workingDossierZh],
  ["inbox", inboxEn, inboxZh],
  ["prompts", promptsEn, promptsZh],
  ["effects", effectsEn, effectsZh],
  ["documentation", documentationEn, documentationZh],
];

describe("the message catalogs", () => {
  it("keys zh and en by the same message IDs", () => {
    const english = Object.keys(catalogs.en).sort();
    const chinese = Object.keys(catalogs.zh).sort();

    expect(chinese).toEqual(english);
    expect(english.length).toBeGreaterThan(30);
  });

  it("leaves no message empty", () => {
    for (const locale of ["en", "zh"] as const) {
      for (const [id, text] of Object.entries(catalogs[locale])) {
        expect(text.trim(), `${locale} ${id}`).not.toBe("");
      }
    }
  });

  it("keeps the pre-split message IDs and translations unchanged", () => {
    expect(catalogs.en).toEqual(snapshot.en);
    expect(catalogs.zh).toEqual(snapshot.zh);
    expect(messageEn).toEqual(snapshot.en);
    expect(messageZh).toEqual(snapshot.zh);
  });

  it("defines no message key twice across the split modules", () => {
    for (const [locale, field] of [
      ["en", 1],
      ["zh", 2],
    ] as const) {
      const keys = new Set<string>();
      for (const [name, en, zh] of messageModules) {
        const module = field === 1 ? en : zh;
        for (const key of Object.keys(module)) {
          expect(keys.has(key), `${locale} ${key} duplicated in ${name}`).toBe(
            false,
          );
          keys.add(key);
        }
      }
    }
  });

  it("has real Chinese, not copied English, for navigation", () => {
    expect(message("zh", "nav.myWork")).toBe("我的工作");
    expect(message("en", "nav.myWork")).toBe("My work");
    expect(message("zh", "page.myWork.title")).not.toBe(
      message("en", "page.myWork.title"),
    );
  });

  it("fills counts into a message", () => {
    expect(
      formatMessage("en", "questionnaire.waitingCount", { count: 3 }),
    ).toBe("3 waiting");
    expect(
      formatMessage("zh", "questionnaire.waitingCount", { count: 3 }),
    ).toBe("3 项待处理");
  });

  it("leaves an unknown placeholder visible instead of dropping the message", () => {
    expect(formatMessage("en", "questionnaire.waitingCount", {})).toBe(
      "{count} waiting",
    );
  });

  it("types every route title as a catalog message", () => {
    const routeTitles: MessageId[] = [
      "page.myWork.title",
      "page.workflows.title",
      "page.questionnaire.title",
      "page.skills.title",
      "page.runs.title",
      "page.evaluations.title",
      "page.activity.title",
      "page.admin.title",
      "page.settings.title",
      "page.notFound.title",
    ];
    for (const id of routeTitles) {
      expect(catalogs.en[id]).toEqual(expect.any(String));
      expect(catalogs.zh[id]).toEqual(expect.any(String));
    }
  });
});
