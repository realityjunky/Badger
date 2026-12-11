import { createHash } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { ScriptEffectSuggestion } from "@realityjunky/badger";

const base = `http://127.0.0.1:${process.env["BADGER_E2E_BASE_PATH_PORT"] ?? "4320"}/badger`;

async function call(
  page: Page,
  method: string,
  path: string,
  body?: unknown,
  token?: string,
) {
  return page.evaluate(
    async ({ method, path, body, token }) => {
      const response = await fetch(`/badger/api/v1${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          ...(token
            ? {
                authorization: `Bearer ${token}`,
                "x-badger-agent-host": "Browser study Agent",
              }
            : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const value = await response.json();
      if (!response.ok)
        throw new Error(
          `${method} ${path}: ${response.status} ${JSON.stringify(value)}`,
        );
      return value;
    },
    { method, path, body, token },
  );
}

test("the Engineer reviews recommendations in chat and the uploader confirms the selected set from one link", async ({
  page,
}) => {
  await page.goto(base + "/my-work");
  const { preferences } = await call(page, "GET", "/me/preferences");
  await call(page, "PUT", "/me/preferences", {
    revision: preferences.revision,
    language: "en",
    theme: "light",
    fontScale: 100,
    railCollapsed: false,
  });
  const name = "chat-effects-" + Date.now();
  const { group } = await call(page, "POST", "/groups", { name });
  const { workflow, version } = await call(page, "POST", "/workflows", {
    groupId: group.id,
    name,
    goal: "Review the local writer",
    intent: "new-skill",
    locale: "en",
  });
  const { skill } = await call(page, "POST", "/skills", {
    groupId: group.id,
    name,
  });
  const script = "printf result > result.txt\n";
  const files = [
    {
      path: "SKILL.md",
      content: Buffer.from(
        `---\nname: ${name}\ndescription: Reviewed writer\n---\nRun the writer.\n`,
      ).toString("base64"),
    },
    {
      path: "scripts/write.sh",
      content: Buffer.from(script).toString("base64"),
    },
  ];
  const { preview } = await call(
    page,
    "POST",
    `/skills/${skill.id}/upload-preview`,
    { files },
  );
  await call(page, "POST", `/skills/${skill.id}/versions`, {
    files,
    expectedHash: preview.hash,
    confirmed: true,
  });
  const workflowPath = `/workflows/${workflow.id}/versions/${version.id}`;
  const pin = { skillId: skill.id, hash: preview.hash };
  await call(page, "POST", workflowPath + "/pins", pin);
  await page.goto(base + "/skills?workflow=" + workflow.id);
  const selector = page.getByRole("combobox", { name: "Skill", exact: true });
  await selector.click();
  await expect(
    page.getByRole("option").filter({ hasText: name }),
  ).toContainText("Effect review not started");
  await selector.press("Escape");
  await page.getByRole("button", { name: "Copy Skill review prompt" }).click();
  await expect(page.getByRole("dialog").getByRole("textbox")).toHaveValue(
    /skill_effect_reviews/,
  );
  await page.keyboard.press("Escape");
  const { secret } = await call(page, "POST", "/me/tokens", {
    workflowRoles: [{ workflowId: workflow.id, roles: ["Engineer"] }],
    name: "Chat review",
    scopes: ["engineer"],
  });
  const API = workflowPath + "/skill-effect-reviews";
  const draft = {
    ...pin,
    revision: 0,
    note: "Save the declared output.",
    changes: [
      {
        ...pin,
        path: "scripts/write.sh",
        effects: ["local-writes"],
        rationale: "Writes result.txt.",
        conditionalBehavior: "",
        uncertainty: null,
        uncertaintyAnswer: "",
        reviewed: false,
        evidence: [
          {
            ...pin,
            path: "scripts/write.sh",
            fileHash: createHash("sha256").update(script).digest("hex"),
            startLine: 1,
            endLine: 1,
          },
        ],
      },
    ],
  };
  const recommended = await call(page, "POST", API + "/preview", draft, secret);
  const saved = await call(
    page,
    "POST",
    API + "/save",
    {
      ...draft,
      previewHash: recommended.previewHash,
      instruction: "Apply this draft.",
    },
    secret,
  );
  const { handoffs } = await call(
    page,
    "POST",
    API + "/handoff",
    { selection: [{ ...pin, revision: saved.revision }] },
    secret,
  );
  await page.goto(base + "/skills");
  const pending = page.getByRole("region", {
    name: "Awaiting your confirmation",
  });
  const reviewLink = pending.getByRole("link").filter({ hasText: name });
  await expect(reviewLink).toHaveAttribute(
    "href",
    base.replace(/^https?:\/\/[^/]+/, "") + handoffs[0].path,
  );
  await reviewLink.click();
  await expect(
    page.getByRole("heading", { name: "Confirm Skill declarations" }),
  ).toBeVisible();
  const edit = {
    ...draft,
    revision: saved.revision,
    changes: draft.changes.map((row) => ({
      ...row,
      rationale: "Writes the selected result to result.txt.",
    })),
  };
  const changed = await call(page, "POST", API + "/preview", edit, secret);
  await call(
    page,
    "POST",
    API + "/save",
    {
      ...edit,
      previewHash: changed.previewHash,
      instruction: "Apply the amended explanation.",
    },
    secret,
  );
  await page.getByRole("button", { name: /Personally confirm/ }).click();
  await expect(
    page.getByRole("button", { name: /Personally confirm/ }),
  ).toBeDisabled();
  await expect(page.locator("summary").filter({ hasText: name })).toContainText(
    "Current revision 2",
  );
  await page.getByRole("button", { name: "Open updated review" }).click();
  await expect(page).not.toHaveURL(base + handoffs[0].path);
  await expect(
    page.getByRole("button", { name: /Personally confirm/ }),
  ).toBeEnabled();
  await page.locator("summary").filter({ hasText: name }).click();
  await expect(
    page.getByText("local-writes · Writes the selected result to result.txt."),
  ).toBeVisible();
  await page.getByRole("button", { name: /Personally confirm/ }).click();
  await expect(
    page
      .getByRole("region", { name: "Confirm Skill declarations" })
      .getByRole("status"),
  ).toContainText(/confirmed/i);
  await page.goto(base + "/skills?workflow=" + workflow.id);
  await selector.click();
  await expect(
    page.getByRole("option").filter({ hasText: name }),
  ).toContainText("Uploader confirmed");
  await expect(reviewLink).toHaveCount(0);
});

test("an optional Agent draft opens in the Skill Library for personal uploader confirmation", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(10_000);
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  await page.goto(`${base}/my-work`);
  const { preferences } = await call(page, "GET", "/me/preferences");
  await call(page, "PUT", "/me/preferences", {
    revision: preferences.revision,
    language: "en",
    theme: "light",
    fontScale: 100,
    railCollapsed: false,
  });
  await page.reload();
  const name = `effects-${Date.now()}`;
  const { group } = await call(page, "POST", "/groups", { name });
  const { workflow, version } = await call(page, "POST", "/workflows", {
    groupId: group.id,
    name,
    goal: "Review script effects from pinned files",
    intent: "new-skill",
    locale: "en",
  });
  const { skill } = await call(page, "POST", "/skills", {
    groupId: group.id,
    name,
  });
  const script = "#!/bin/sh\nprintf example > output.txt\n";
  const files = [
    {
      path: "SKILL.md",
      content: Buffer.from(
        `---\nname: ${name}\ndescription: Example source\n---\nRead scripts/run.sh.\n`,
      ).toString("base64"),
    },
    { path: "scripts/run.sh", content: Buffer.from(script).toString("base64") },
    {
      path: "scripts/verify.sh",
      content: Buffer.from(script).toString("base64"),
    },
  ];
  const { preview: upload } = await call(
    page,
    "POST",
    `/skills/${skill.id}/upload-preview`,
    { files },
  );
  expect(upload.scripts).toEqual([
    { path: "scripts/run.sh", sideEffects: "undeclared" },
    { path: "scripts/verify.sh", sideEffects: "undeclared" },
  ]);
  await call(page, "POST", `/skills/${skill.id}/versions`, {
    files,
    confirmed: true,
    expectedHash: upload.hash,
  });
  const path = `/workflows/${workflow.id}/versions/${version.id}`;
  const effects = `/skills/${skill.id}/versions/${upload.hash}/effects`;
  const skillUrl = `${base}/skills/${skill.id}/versions/${upload.hash}`;
  const pin = { skillId: skill.id, hash: upload.hash };
  await call(page, "POST", `${path}/pins`, pin);
  await page.goto(`${base}${path}#sources`);
  const study = page.locator("#source-study");
  const reviewSources = page.getByRole("button", {
    name: "Review Sources",
    exact: true,
  });
  await expect(reviewSources).toBeVisible({ timeout: 20_000 });
  await reviewSources.click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm source set" })
    .click();
  await expect(page.getByText(/^Sources confirmed /u)).toBeVisible();
  await page.goto(`${base}${path}#source-study`);
  await expect(
    study.getByRole("button", { name: "Copy prompt" }),
  ).toBeVisible();
  await expect(
    study.getByRole("tab", { name: "Script effect review" }),
  ).toHaveCount(0);

  await page.goto(skillUrl);
  await page
    .getByRole("tab", { name: "Script effect review", exact: true })
    .click();
  const review = page.getByRole("region", {
    name: `Script effect review · ${name}`,
    exact: true,
  });
  await expect(review).toContainText("No declaration");
  await review.getByRole("button", { name: "Start review" }).click();
  await expect(
    review.getByRole("button", { name: "Save review draft" }),
  ).toBeVisible();
  await expect(
    review.getByRole("button", { name: "Request clarification" }),
  ).toHaveCount(0);

  await page.goto(
    `${base}/questionnaire?workflow=${workflow.id}&version=${version.id}&panel=suggestions`,
  );
  await page
    .getByRole("button", { name: "Request drafting", exact: true })
    .click();
  const request = page.getByRole("dialog", {
    name: "Request drafting",
    exact: true,
  });
  await request.getByLabel("Work to draft").click();
  await page
    .locator(".ant-select-item-option")
    .filter({ hasText: "Draft script effects (optional)" })
    .click();
  await request
    .getByRole("button", { name: "Request drafting", exact: true })
    .click();
  await expect(request).toBeHidden();
  const { jobs } = await call(page, "GET", `${path}/drafting-jobs`);
  const job = jobs.find(
    (entry: { kind: string }) => entry.kind === "source-study",
  );
  const { secret } = await call(page, "POST", "/me/tokens", {
    workflowRoles: [{ workflowId: workflow.id, roles: ["Engineer"] }],
    name: "Browser study Agent",
    scopes: ["engineer"],
  });
  const claim = await call(
    page,
    "POST",
    `${path}/drafting-jobs/${job.id}/claim`,
    { revision: job.revision },
    secret,
  );
  expect(claim.contextBundle.scriptEffectContract.schemaVersion).toBe(1);
  const result = {
    facts: [
      {
        statement: "The script writes output.txt.",
        evidence: [
          {
            ...pin,
            path: "scripts/run.sh",
            fileHash: createHash("sha256").update(script).digest("hex"),
            startLine: 2,
            endLine: 2,
          },
        ],
      },
    ],
    interfaces: [],
    scriptEffects: ["scripts/run.sh", "scripts/verify.sh"].map((path) => ({
      ...pin,
      path,
      effects: ["local-writes"],
      rationale: "The script writes output.txt.",
      evidence: [
        {
          ...pin,
          path,
          fileHash: createHash("sha256").update(script).digest("hex"),
          startLine: 2,
          endLine: 2,
        },
      ],
      conditionalBehavior: "Writes on every invocation.",
      uncertainty: "Does this also contact a remote service?",
    })),
  };
  await call(
    page,
    "POST",
    `${path}/drafting-jobs/${job.id}/submit`,
    {
      leaseId: claim.job.lease.id,
      contextHash: job.contextHash,
      result,
    },
    secret,
  );
  expect((await call(page, "GET", effects)).review).toBeNull();
  await page
    .getByRole("region", { name: "Drafting jobs and suggestions" })
    .getByRole("button", { name: "Reload records", exact: true })
    .click();
  const card = page.getByTestId("drafting-job");
  await expect(
    card.getByRole("button", { name: "Review decisions" }),
  ).toHaveCount(0);
  await card
    .getByRole("button", { name: "Send effect draft to uploader" })
    .click();
  await expect(
    page.getByText("The review is available on the Skill version."),
  ).toBeVisible();
  await page.goto(`${base}/my-work#inbox`);
  await page
    .locator("#inbox")
    .getByRole("link", { name: `${name} · Script effect review`, exact: true })
    .click();
  await expect(page).toHaveURL(`${skillUrl}?tab=effects`);
  await expect(review).toContainText(
    "Does this also contact a remote service?",
  );
  const runTab = review.getByRole("tab", { name: /^1\. scripts\/run\.sh/u });
  const verifyTab = review.getByRole("tab", {
    name: /^2\. scripts\/verify\.sh/u,
  });
  const marker = (tab: Locator) => tab.locator(".uncertainty-tab-marker");
  await expect(marker(runTab)).toBeVisible();
  await expect(marker(verifyTab)).toBeVisible();
  const citation = review.getByRole("button", {
    name: "scripts/run.sh:2–2",
    exact: true,
  });
  await expect(citation).toBeHidden();
  await review.getByText("Source evidence", { exact: true }).click();
  await citation.click();
  const cited = page.getByRole("dialog", {
    name: "Cited immutable source lines",
  });
  await expect(cited).toContainText("printf example > output.txt");
  await cited.getByRole("button", { name: "Close", exact: true }).click();
  await review
    .getByLabel("Clarification or correction note", { exact: true })
    .fill(
      "Please confirm whether the invoked helper uses a network connection.",
    );
  await review
    .getByRole("button", { name: "Request clarification", exact: true })
    .click();
  await expect(review).toContainText(
    "Please confirm whether the invoked helper uses a network connection.",
  );
  await review
    .getByRole("button", {
      name: "Review complete declaration set",
      exact: true,
    })
    .click();
  await expect(
    review.getByRole("alert").filter({ hasText: "Finish every script" }),
  ).toBeVisible();
  const row = review.getByRole("article", {
    name: "scripts/run.sh",
    exact: true,
  });
  const answer = row.getByLabel("Answer the uncertainty scripts/run.sh", {
    exact: true,
  });
  const answerText =
    "No remote service is contacted. This version writes only output.txt.";
  await answer.fill(answerText);
  await expect(row.getByRole("status")).toHaveText("Unsaved edits");
  await expect(marker(runTab)).toBeVisible();
  const labels = row.getByRole("combobox", {
    name: "Script side effects scripts/run.sh",
    exact: true,
  });
  await labels.click();
  await page
    .locator(".ant-select-item-option")
    .filter({ hasText: /^None$/u })
    .click();
  await expect(
    row.locator(".ant-select-selection-item").first(),
  ).toHaveAttribute("title", "None");
  await page
    .locator(".ant-select-item-option")
    .filter({ hasText: /^Local writes$/u })
    .click();
  await labels.press("Escape");
  await expect(
    row.locator(".ant-select-selection-item").first(),
  ).toHaveAttribute("title", "Local writes");
  await expect(runTab).toHaveAttribute("aria-selected", "true");
  await expect(row.getByRole("checkbox")).toHaveCount(0);
  await row
    .getByRole("button", { name: "Save review draft", exact: true })
    .click();
  await expect(row.getByRole("status")).toHaveText("Review draft saved");
  await expect(marker(runTab)).toHaveCount(0);
  await expect(marker(verifyTab)).toBeVisible();
  expect((await call(page, "GET", effects)).review).toMatchObject({
    kind: "review",
    content: {
      scripts: [{ uncertaintyAnswer: answerText }, { uncertaintyAnswer: "" }],
    },
  });
  await page.reload();
  await expect(answer).toHaveValue(answerText);
  await expect(marker(runTab)).toHaveCount(0);
  await verifyTab.click();
  const verifyRow = review.getByRole("article", {
    name: "scripts/verify.sh",
    exact: true,
  });
  await verifyRow
    .getByLabel("Answer the uncertainty scripts/verify.sh", { exact: true })
    .fill("This script also only writes output.txt.");
  await verifyRow
    .getByRole("button", { name: "Save review draft", exact: true })
    .click();
  await expect(marker(verifyTab)).toHaveCount(0);
  await runTab.click();
  await expect(answer).toHaveValue(answerText);
  await review
    .getByRole("button", {
      name: "Review complete declaration set",
      exact: true,
    })
    .click();
  const confirmation = page.getByRole("dialog", {
    name: "Review complete declaration set",
    exact: true,
  });
  await expect(confirmation).toContainText(upload.hash);
  await expect(confirmation).toContainText("No remote service is contacted");
  await expect(review).toContainText("Review draft");
  expect(
    (await call(page, "GET", effects)).review.content.scripts[0].reviewed,
  ).toBe(false);
  await confirmation
    .getByRole("button", {
      name: "Personally confirm declarations",
      exact: true,
    })
    .click();
  await expect(confirmation).toBeHidden();
  await expect(review).toContainText("Uploader confirmed");
  expect(
    (await call(page, "GET", "/me/inbox")).items.find(
      (entry: { kind: string }) => entry.kind === "script-effect-review",
    ).state,
  ).toBe("done");
  await page.goto(
    `${base}/source-reviews/${skill.id}/${upload.hash}#source-study`,
  );
  await page.setViewportSize({ width: 375, height: 812 });
  for (const theme of ["light", "dark"] as const) {
    const current = await call(page, "GET", "/me/preferences");
    await call(page, "PUT", "/me/preferences", {
      revision: current.preferences.revision,
      language: "en",
      theme,
      fontScale: 100,
      railCollapsed: false,
    });
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(review).toContainText("Uploader confirmed");
    await expect(
      review.getByRole("button", { name: "Reload records", exact: true }),
    ).toBeEnabled();
    await expect(
      review.getByRole("button", { name: "Correct declarations", exact: true }),
    ).toBeEnabled();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath(`script-effects-${theme}-mobile.png`),
      fullPage: true,
      animations: "disabled",
    });
  }
  expect(problems).toEqual([]);
});

async function expectWrappedTabs(tabList: Locator, count: number) {
  await expect(tabList.getByRole("tab")).toHaveCount(count);
  await expect
    .poll(() =>
      tabList.evaluate((list) => {
        const { left, right } = list.getBoundingClientRect();
        const bounds = Array.from(
          list.querySelectorAll('[role="tab"]'),
          (tab) => tab.getBoundingClientRect(),
        );
        return {
          wrapped: new Set(bounds.map((tab) => tab.top)).size > 1,
          fits: bounds.every(
            (tab) =>
              tab.width > 0 &&
              tab.left >= left - 1 &&
              tab.right <= right + 1 &&
              tab.right <= window.innerWidth + 1,
          ),
        };
      }),
    )
    .toEqual({ wrapped: true, fits: true });
}

test("source-study suggestions wrap numbered tabs and keep edits without confirming uploader declarations", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(10_000);
  await page.goto(`${base}/my-work`);
  const { preferences } = await call(page, "GET", "/me/preferences");
  await call(page, "PUT", "/me/preferences", {
    revision: preferences.revision,
    language: "en",
    theme: "system",
    fontScale: 100,
    railCollapsed: false,
  });
  await page.reload();
  const name = `source-tabs-${Date.now()}`;
  const { group } = await call(page, "POST", "/groups", { name });
  const { workflow, version } = await call(page, "POST", "/workflows", {
    groupId: group.id,
    name,
    goal: "Review source statements and script effect suggestions.",
    intent: "new-skill",
    locale: "en",
  });
  const { skill } = await call(page, "POST", "/skills", {
    groupId: group.id,
    name,
  });
  const scripts = [
    {
      path: "scripts/write.sh",
      content:
        '#!/bin/sh\nprintf example > output.txt\nif [ "$FETCH_REMOTE" = 1 ]; then curl https://example.test/input; fi\n',
    },
    { path: "scripts/inspect.sh", content: "#!/bin/sh\nprintf example\n" },
    ...Array.from({ length: 22 }, (_, index) => ({
      path: `scripts/inspect-${index + 1}.sh`,
      content: "#!/bin/sh\nprintf example\n",
    })),
  ];
  const files = [
    {
      path: "SKILL.md",
      content: Buffer.from(
        `---\nname: ${name}\ndescription: Source review example\n---\nInspect the example scripts.\n`,
      ).toString("base64"),
    },
    ...scripts.map((script) => ({
      path: script.path,
      content: Buffer.from(script.content).toString("base64"),
    })),
  ];
  const { preview: upload } = await call(
    page,
    "POST",
    `/skills/${skill.id}/upload-preview`,
    { files },
  );
  await call(page, "POST", `/skills/${skill.id}/versions`, {
    files,
    confirmed: true,
    expectedHash: upload.hash,
  });
  const path = `/workflows/${workflow.id}/versions/${version.id}`;
  const jobs = `${path}/drafting-jobs`;
  const effects = `/skills/${skill.id}/versions/${upload.hash}/effects`;
  const pin = { skillId: skill.id, hash: upload.hash };
  await call(page, "POST", `${path}/pins`, pin);
  await page.goto(`${base}${path}#sources`);
  await page
    .getByRole("button", { name: "Review Sources", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm source set" })
    .click();
  await expect(page.getByText(/^Sources confirmed /u)).toBeVisible();
  const { record } = await call(page, "POST", `${path}/source-study/facts`, {
    statement: "The inspected example script prints a value.",
    evidence: [
      {
        ...pin,
        path: scripts[1]!.path,
        fileHash: createHash("sha256")
          .update(scripts[1]!.content)
          .digest("hex"),
        startLine: 2,
        endLine: 2,
      },
    ],
  });
  await call(page, "DELETE", `${path}/source-study/facts/${record.id}`, {
    revision: record.revision,
  });
  const { job } = await call(page, "POST", jobs, {
    kind: "source-study",
    skillId: skill.id,
    confirmed: true,
  });
  const { secret } = await call(page, "POST", "/me/tokens", {
    workflowRoles: [{ workflowId: workflow.id, roles: ["Engineer"] }],
    name: "Source review Agent",
    scopes: ["engineer"],
  });
  const claim = await call(
    page,
    "POST",
    `${jobs}/${job.id}/claim`,
    { revision: job.revision },
    secret,
  );
  const evidence = scripts.map((script) => ({
    ...pin,
    path: script.path,
    fileHash: createHash("sha256").update(script.content).digest("hex"),
    startLine: 2,
    endLine: 2,
  }));
  const result = {
    facts: [
      { statement: "The first script writes a file.", evidence: [evidence[0]] },
      {
        statement: "The second script prints a value.",
        evidence: [evidence[1]],
      },
      ...Array.from({ length: 94 }, (_, index) => ({
        statement: `Output observation ${index + 3}.`,
        evidence: [evidence[1]],
      })),
    ],
    interfaces: [],
    scriptEffects: scripts.map((script, index) => ({
      ...pin,
      path: script.path,
      effects: [index === 0 ? "local-writes" : "network"],
      rationale: "Initial Agent suggestion.",
      evidence: [evidence[index]],
      conditionalBehavior: "Initial behavior description.",
      uncertainty: "Which conditions apply?",
    })),
  };
  await page.goto(
    `${base}/questionnaire?workflow=${workflow.id}&version=${version.id}&group=${group.id}&panel=suggestions&job=${job.id}`,
  );
  const card = page.locator(`#drafting-job-${job.id}`);
  await card
    .getByRole("button", { name: "Review suggestions", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Review suggestions",
    exact: true,
  });
  await expect(dialog).toContainText("No saved suggestions yet.");
  for (const name of ["Save", "Finish editing"])
    await expect(
      dialog.getByRole("button", { name, exact: true }),
    ).toBeDisabled();
  const { job: submitted } = await call(
    page,
    "POST",
    `${jobs}/${job.id}/submit`,
    {
      leaseId: claim.job.lease.id,
      contextHash: job.contextHash,
      result,
      keepClaim: true,
    },
    secret,
  );
  await expect(dialog).toContainText(result.facts[0]!.statement, {
    timeout: 12_000,
  });
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await dialog.getByRole("tab", { name: "2", exact: true }).click();
  await expect(dialog).toContainText(result.facts[1]!.statement);
  await dialog
    .getByRole("tab", { name: "Script effect review", exact: true })
    .click();
  await expect(
    dialog.getByRole("heading", { name: scripts[0]!.path }),
  ).toBeVisible();
  await dialog.getByRole("tab", { name: "2", exact: true }).click();
  await expect(
    dialog.getByRole("heading", { name: scripts[1]!.path }),
  ).toBeVisible();
  await expect(dialog.getByRole("combobox")).toHaveCount(0);
  await dialog
    .getByRole("button", { name: "Close", exact: true })
    .last()
    .click();
  const viewed = (await call(page, "GET", `${jobs}/${job.id}`)).job;
  expect(viewed).toMatchObject({
    status: "claimed",
    revision: submitted.revision,
    lease: { claimHash: claim.job.lease.claimHash },
  });
  await call(
    page,
    "POST",
    `${jobs}/${job.id}/finish`,
    {
      leaseId: claim.job.lease.id,
      contextHash: job.contextHash,
    },
    secret,
  );
  await expect(
    card.getByText("Awaiting your review", { exact: true }),
  ).toBeVisible({ timeout: 12_000 });
  await card
    .getByRole("button", { name: "Review suggestions", exact: true })
    .click();
  await expect(
    dialog.getByRole("tab", { name: "Statements", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    dialog.getByRole("tab", { name: "Script effect review", exact: true }),
  ).toBeVisible();
  const statement = dialog.getByRole("textbox", {
    name: "Statement",
    exact: true,
  });
  await expect(statement).toHaveValue(result.facts[0]!.statement);
  await statement.fill("The first script writes output.txt.");
  await dialog.getByRole("tab", { name: "2", exact: true }).click();
  await expect(statement).toHaveValue(result.facts[1]!.statement);
  await statement.fill("The second script prints only to standard output.");
  await dialog
    .getByRole("tab", { name: "Script effect review", exact: true })
    .click();
  await expect(
    dialog.getByRole("heading", { name: scripts[0]!.path }),
  ).toBeVisible();
  await dialog.getByRole("combobox", { name: "Script side effects" }).click();
  await page
    .locator(".ant-select-dropdown:visible")
    .getByTitle("Network", { exact: true })
    .click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".ant-select-dropdown:visible")).toHaveCount(0);
  await dialog
    .getByRole("textbox", { name: "Why these effects apply", exact: true })
    .fill("Writes output.txt and can fetch remote input.");
  await dialog
    .getByRole("textbox", {
      name: "Conditional behavior and invoked tools",
      exact: true,
    })
    .fill("The curl command runs only when FETCH_REMOTE=1.");
  await dialog
    .getByRole("textbox", { name: "Uncertainty to resolve", exact: true })
    .fill("Does the remote endpoint require authentication?");
  await dialog.getByRole("tab", { name: "2", exact: true }).click();
  await expect(
    dialog.getByRole("heading", { name: scripts[1]!.path }),
  ).toBeVisible();
  await dialog.getByRole("combobox", { name: "Script side effects" }).click();
  await page
    .locator(".ant-select-dropdown:visible")
    .getByTitle("None", { exact: true })
    .click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".ant-select-dropdown:visible")).toHaveCount(0);
  await dialog
    .getByRole("textbox", { name: "Why these effects apply", exact: true })
    .fill("Only writes to standard output; no files or network access.");
  await dialog
    .getByRole("textbox", {
      name: "Conditional behavior and invoked tools",
      exact: true,
    })
    .fill("Prints on every invocation.");
  await dialog
    .getByRole("textbox", { name: "Uncertainty to resolve", exact: true })
    .fill("");
  await dialog.getByRole("tab", { name: "Statements", exact: true }).click();
  await expect(statement).toHaveValue(
    "The second script prints only to standard output.",
  );
  await dialog.getByRole("tab", { name: "1", exact: true }).click();
  await expect(statement).toHaveValue("The first script writes output.txt.");
  await dialog
    .getByRole("tab", { name: "Script effect review", exact: true })
    .click();
  await dialog.getByRole("tab", { name: "1", exact: true }).click();
  await expect(
    dialog.getByRole("textbox", {
      name: "Conditional behavior and invoked tools",
      exact: true,
    }),
  ).toHaveValue("The curl command runs only when FETCH_REMOTE=1.");
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await dialog.screenshot({
      path: info.outputPath(`source-suggestions-${theme}.png`),
      animations: "disabled",
    });
  }
  await page.setViewportSize({ width: 375, height: 812 });
  const scriptTabs = dialog.getByRole("tablist", {
    name: "Script effect review",
  });
  await expectWrappedTabs(scriptTabs, scripts.length);
  await scriptTabs.getByRole("tab", { name: "1", exact: true }).press("End");
  await expect(
    dialog.getByRole("heading", { name: scripts.at(-1)!.path, exact: true }),
  ).toBeVisible();
  await dialog.getByRole("tab", { name: "Statements", exact: true }).click();
  const statementTabs = dialog.getByRole("tablist", { name: "Statements" });
  await expectWrappedTabs(statementTabs, result.facts.length);
  await statementTabs
    .getByRole("tab", { name: String(result.facts.length), exact: true })
    .click();
  await expect(statement).toHaveValue(result.facts.at(-1)!.statement);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("button", { name: "Finish editing", exact: true })
    .click();
  await expect(dialog).toBeHidden();
  const saved = (await call(page, "GET", `${jobs}/${job.id}`)).job;
  expect(saved.result).toEqual(result);
  expect(saved.resultHash).toBe(submitted.resultHash);
  expect(
    saved.review.result.facts.map(
      (fact: { statement: string }) => fact.statement,
    ),
  ).toEqual([
    "The first script writes output.txt.",
    "The second script prints only to standard output.",
    ...result.facts.slice(2).map((fact) => fact.statement),
  ]);
  expect(saved.review.result.scriptEffects).toEqual([
    {
      ...result.scriptEffects[0],
      effects: ["local-writes", "network"],
      rationale: "Writes output.txt and can fetch remote input.",
      conditionalBehavior: "The curl command runs only when FETCH_REMOTE=1.",
      uncertainty: "Does the remote endpoint require authentication?",
    },
    {
      ...result.scriptEffects[1],
      effects: ["none"],
      rationale: "Only writes to standard output; no files or network access.",
      conditionalBehavior: "Prints on every invocation.",
      uncertainty: null,
    },
    ...result.scriptEffects.slice(2),
  ]);
  expect((await call(page, "GET", effects)).review).toBeNull();
  await card
    .getByRole("button", { name: "Review decisions", exact: true })
    .click();
  const decision = page.getByRole("dialog", {
    name: "Review decisions",
    exact: true,
  });
  await decision
    .getByRole("tab", { name: "Script effect review", exact: true })
    .click();
  await expect(decision).toContainText(
    "Writes output.txt and can fetch remote input.",
  );
  await expect(decision.getByRole("textbox")).toHaveCount(0);
  await expect(decision.getByRole("combobox")).toHaveCount(0);
  await decision.getByRole("button", { name: "Cancel", exact: true }).click();
  const routed = await call(page, "POST", `${effects}/route`, {
    workflowVersionId: version.id,
    jobId: job.id,
    jobRevision: saved.revision,
    revision: 0,
  });
  expect(routed.review.kind).toBe("proposal");
  expect(routed.review.content.scripts).toEqual(
    saved.review.result.scriptEffects.map((row: ScriptEffectSuggestion) => ({
      ...row,
      reviewed: false,
      uncertaintyAnswer: "",
    })),
  );

  const resultToAccept = { revision: saved.revision, ...saved.review.result };
  const { preview } = await call(
    page,
    "POST",
    `${jobs}/${job.id}/accept-preview`,
    resultToAccept,
  );
  await call(page, "POST", `${jobs}/${job.id}/accept`, {
    ...resultToAccept,
    confirmed: true,
    confirmationHash: preview.confirmationHash,
    requestId: `accept-${job.id}`,
  });
  await page.goto(`${base}${path}#source-study`);
  const study = page.locator("#source-study");
  await study.getByRole("tab", { name: "Source-derived facts" }).click();
  const factTabs = study.getByRole("tablist", { name: "Source-derived facts" });
  await expectWrappedTabs(factTabs, result.facts.length);
  const lastTab = factTabs.getByRole("tab", {
    name: String(result.facts.length),
    exact: true,
  });
  await lastTab.click();
  await expect(lastTab).toHaveAttribute("aria-selected", "true");
});
