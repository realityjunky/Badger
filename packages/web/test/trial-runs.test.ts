import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import type { InboxItem } from "../src/api/inbox.js";
import type { PublicationTrial } from "../src/api/publications.js";
import { InboxItemLink } from "../src/inbox/InboxPanel.js";
import { catalogs, message } from "../src/i18n/catalog.js";
import {
  TrialAcceptConfirmation,
  TrialEvidence,
  TrialList,
} from "../src/pages/workflows/PublicationTrials.js";

const digest = (letter: string) => letter.repeat(64);

function trial(overrides: Partial<PublicationTrial> = {}): PublicationTrial {
  return {
    id: "trial-1",
    workflowId: "wf-1",
    publicationId: "pub-1",
    packageHash: digest("a"),
    reportHash: digest("b"),
    host: "claude",
    passed: true,
    submittedById: "person-engineer",
    submittedByName: "Eng Ineer",
    submittedAt: "2026-11-01T10:00:00.000Z",
    acceptedById: null,
    acceptedByName: null,
    acceptedAt: null,
    ...overrides,
  };
}

describe("publication trial runs on the dashboard", () => {
  it("lists each trial with host, result, submitter, files and acceptance state", () => {
    const accepted = trial({
      id: "trial-passed",
      acceptedById: "person-owner",
      acceptedByName: "Own Er",
      acceptedAt: "2026-11-01T11:00:00.000Z",
    });
    const failed = trial({
      id: "trial-failed",
      host: "codex",
      passed: false,
      reportHash: digest("c"),
      submittedById: "person-operator",
      submittedByName: "Op Erator",
      submittedAt: "2026-11-02T09:00:00.000Z",
    });
    const markup = renderToStaticMarkup(
      createElement(TrialList, {
        basePath: "/",
        workflowId: "wf-1",
        publicationId: "pub-1",
        trials: [accepted, failed],
        canAccept: true,
        busy: false,
        onAccept: () => undefined,
      }),
    );
    expect(markup).toContain("claude");
    expect(markup).toContain("codex");
    expect(markup).toContain("Passed");
    expect(markup).toContain("Failed");
    expect(markup).toContain("Eng Ineer");
    expect(markup).toContain("Op Erator");
    expect(markup).toContain("Accepted");
    expect(markup).toContain("Accepted by Own Er");
    expect(markup).toContain("Accept trial");
    expect(markup).toContain(
      'href="/api/v1/workflows/wf-1/publications/pub-1/trials/trial-failed/report"',
    );
    expect(markup).toContain(
      'href="/api/v1/workflows/wf-1/publications/pub-1/trials/trial-passed/transcript"',
    );
    expect(markup).toContain("Report");
    expect(markup).toContain("Transcript");
  });

  it("offers acceptance only to a Workflow owner and shows an empty state", () => {
    const pending = trial();
    const withoutOwner = renderToStaticMarkup(
      createElement(TrialList, {
        basePath: "/badger",
        workflowId: "wf-1",
        publicationId: "pub-1",
        trials: [pending],
        canAccept: false,
        busy: false,
        onAccept: () => undefined,
      }),
    );
    expect(withoutOwner).not.toContain("Accept trial");
    expect(withoutOwner).toContain("Awaiting acceptance");
    expect(withoutOwner).toContain(
      'href="/badger/api/v1/workflows/wf-1/publications/pub-1/trials/trial-1/report"',
    );
    const empty = renderToStaticMarkup(
      createElement(TrialList, {
        basePath: "/",
        workflowId: "wf-1",
        publicationId: "pub-1",
        trials: [],
        canAccept: true,
        busy: false,
        onAccept: () => undefined,
      }),
    );
    expect(empty).toContain(
      "No trial runs submitted for this publication yet.",
    );
  });

  it("asks for explicit confirmation before accepting a trial", () => {
    const markup = renderToStaticMarkup(
      createElement(TrialAcceptConfirmation, {
        trial: trial({
          host: "codex",
          passed: false,
          submittedByName: "Eng Ineer",
        }),
        busy: false,
        onConfirm: () => undefined,
        onCancel: () => undefined,
      }),
    );
    expect(markup).toContain("Accept this trial run as evidence?");
    expect(markup).toContain(
      "Your signed-in identity will be recorded as accepting this trial run as publication evidence. Publication requirements do not change.",
    );
    expect(markup).toContain("Confirm acceptance");
    expect(markup).toContain("Cancel");
    expect(markup).toContain("codex");
    expect(markup).toContain("Eng Ineer");
  });

  it("lists accepted trials as evidence in the review preview without changing requirements", () => {
    const records = [
      {
        type: "workflow-package",
        id: "pkg-1",
        label: "Assembled package",
        hash: digest("d"),
      },
      {
        type: "trial-run",
        id: "trial-passed",
        label: "Accepted trial run · claude · passed",
        hash: digest("e"),
      },
    ];
    const markup = renderToStaticMarkup(
      createElement(TrialEvidence, { records }),
    );
    expect(markup).toContain("Accepted trial evidence");
    expect(markup).toContain(
      "Accepted trials are evidence only. Approval and publication requirements do not change.",
    );
    expect(markup).toContain("Accepted trial run · claude · passed");
    expect(markup).toContain(digest("e"));
    expect(markup).not.toContain("Assembled package");
    expect(
      renderToStaticMarkup(createElement(TrialEvidence, { records: [] })),
    ).toBe("");
  });

  it("renders a trial-submitted inbox item as a trial awaiting acceptance, not an invalidated publication", () => {
    const item: InboxItem = {
      id: "item-trial",
      workflowVersionId: "version-1",
      workflowName: "Report workflow",
      versionNumber: 3,
      semanticVersion: null,
      gate: "publication",
      kind: "trial-submitted",
      questionId: null,
      questionText: null,
      concernId: null,
      concernText: null,
      state: "unread",
      revision: 1,
      href: "/workflows/wf-1/versions/version-1#review-publication",
      createdAt: "2026-11-01T10:00:00.000Z",
    };
    const markup = renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(InboxItemLink, { item })),
    );
    expect(markup).toContain(
      "Report workflow · v3: trial run submitted for acceptance",
    );
    expect(markup).not.toContain("publication readiness invalidated");
    expect(markup).toContain(
      'href="/workflows/wf-1/versions/version-1#review-publication"',
    );
  });

  it("provides every trial message in English and Chinese", () => {
    const keys = [
      "publication.trialRuns",
      "publication.trialEmpty",
      "publication.trialsFailed",
      "publication.trialHost",
      "publication.trialResult",
      "publication.trialPassed",
      "publication.trialFailed",
      "publication.trialSubmittedBy",
      "publication.trialSubmittedAt",
      "publication.trialAccepted",
      "publication.trialAcceptedBy",
      "publication.trialAccept",
      "publication.trialAcceptTitle",
      "publication.trialAcceptHelp",
      "publication.trialAcceptConfirm",
      "publication.trialAcceptFailed",
      "publication.trialReport",
      "publication.trialTranscript",
      "publication.trialFiles",
      "publication.trialPending",
      "publication.trialEvidence",
      "publication.trialEvidenceNone",
      "publication.trialEvidenceNote",
      "inbox.trialSubmitted",
      "notifications.event.trial-submitted",
      "notifications.waitingFor.trial-submitted",
      "robots.eventHelp.trial-submitted",
    ] as const;
    for (const key of keys) {
      expect(catalogs.en[key]?.trim(), `en ${key}`).toBeTruthy();
      expect(catalogs.zh[key]?.trim(), `zh ${key}`).toBeTruthy();
    }
    expect(message("en", "publication.trialRuns")).toBe("Trial runs");
    expect(message("zh", "publication.trialRuns")).toBe("试运行");
    expect(message("zh", "publication.trialAcceptTitle")).toBe(
      "将此试运行采纳为证据？",
    );
  });
});
