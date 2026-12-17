import {
  expect,
  test,
  type Page,
  type APIRequestContext,
} from "@playwright/test";

test("opens the blocked half of a submitted package writer and its findings", async ({
  page,
  request,
  baseURL,
}) => {
  await checkReport(page, request, baseURL, false);
});
test("shows one drafting prompt and the reviewed revision", async ({
  page,
  request,
  baseURL,
}) => {
  await checkReport(page, request, baseURL, true);
});
for (const state of ["queued", "staged"] as const) {
  test(`shows the source of ${state} prefix-only writing and the available action`, async ({
    page,
    request,
    baseURL,
  }) => {
    await checkReport(page, request, baseURL, true, state);
  });
}
async function checkReport(
  page: Page,
  request: APIRequestContext,
  baseURL: string | undefined,
  combined: boolean,
  reuse?: "queued" | "staged",
) {
  const headers = { origin: new URL(baseURL!).origin };
  const group = await request.post("/api/v1/groups", {
    headers,
    data: { name: "Writer report " + Date.now() },
  });
  await expect(group).toBeOK();
  const created = await request.post("/api/v1/workflows", {
    headers,
    data: {
      groupId: (await group.json()).group.id,
      name: "writer-report-" + Date.now(),
      goal: "Prepare a reviewed report.",
      intent: "new-skill",
      locale: "en",
    },
  });
  await expect(created).toBeOK();
  const { workflow, version } = await created.json();
  const path = "/workflows/" + workflow.id + "/versions/" + version.id;
  const contract = { nodes: {}, outputSchemas: [] };
  await page.route("**/api/v1" + path, async (route) => {
    const detail = await (await route.fetch()).json();
    await route.fulfill({
      json: {
        ...detail,
        jobs: [...detail.jobs, { kind: "generate", status: "succeeded" }],
      },
    });
  });
  await page.route("**/api/v1" + path + "/working-dossier", async (route) => {
    const dossier = await (await route.fetch()).json();
    await route.fulfill({
      json: {
        ...dossier,
        available: true,
        revision: 1,
        content: { ...dossier.content, contract },
      },
    });
  });
  const lanes = [
    { id: "workflow-entry", dependencies: [] },
    { id: "skill-review", dependencies: ["workflow-entry"] },
  ];
  const finding = {
    severity: "important",
    problem: "Which reports may be recorded?",
    fix: "Ask the report owner.",
    disposition: {
      route: "question",
      subject: "Recording decision",
      target: "/topics/guardrails",
      authority: "Report owner",
      acceptance: "Define when recording is allowed.",
    },
  };
  const planFinding = {
    severity: "critical",
    problem: "The report has no verifier requirement.",
    disposition: {
      route: "plan",
      subject: "Report verification",
      target: "/nodes/report",
      authority: "Report owner",
      acceptance: "Identify the required verifier.",
      due: "run",
    },
  };
  await page.route("**/api/v1" + path + "/package", (route) =>
    route.fulfill({
      json: {
        canGenerate: true,
        jobs: [],
        package: {
          id: "candidate",
          status: "current",
          files: [],
          authoringPlan: {
            semanticDossier: { workingDossier: { content: { contract } } },
            lanes,
            dag: { wave2: ["workflow-entry"], barrier: ["skill-review"] },
          },
        },
      },
    }),
  );
  await page.route("**/api/v1" + path + "/package/authoring", (route) =>
    route.fulfill({
      json: {
        mapped: true,
        current: true,
        followUps: [],
        readiness: {
          recovery: {},
          lanes: Object.fromEntries(
            lanes.map((l) => [l.id, { ...l, status: "PENDING", blockers: [] }]),
          ),
          records: {},
          completedLanes: [],
          status: "in-progress",
        },
        jobs: [
          {
            id: "writer",
            combinedPackage: combined,
            ...(reuse && {
              prefixReuse: {
                fromPrefix: "report",
                toPrefix: "rp",
                nodeCount: 2,
                packageHash: "b".repeat(64),
                packageId: "prior",
                jobId: "original",
                resultHash: "a".repeat(64),
              },
            }),
            laneId: "workflow-entry",
            kind: "authoring-lane",
            status: reuse === "queued" ? "queued" : "submitted",
            revision: 4,
            staged: reuse === "staged",
            result: {
              laneOutput: {
                lane: "workflow-entry",
                status: "DONE",
                summary: "The entry Skill is ready.",
              },
              nodeGuidance: {
                lane: "skill-core",
                status: combined ? "DONE" : "BLOCKED",
                ...(combined
                  ? { summary: "The Node guide is ready." }
                  : {
                      summary: "Recording needs a decision.",
                      findings: [finding, planFinding],
                    }),
              },
              ...(combined &&
                reuse !== "queued" && {
                  packageReview: {
                    lane: "skill-review",
                    status: reuse ? "DONE" : "BLOCKED",
                    summary: "Recording needs a decision.",
                    findings: [finding, planFinding],
                  },
                }),
            },
          },
        ],
      },
    }),
  );
  const observation = {
    id: "observation",
    job_id: "writer",
    package_id: "candidate",
    ordinal: 0,
    lane: "skill-core",
    current: true,
    finding,
    finding_ids: ["recording"],
  };
  await page.route("**/api/v1" + path + "/package/findings", (route) =>
    route.fulfill({
      json: {
        hash: "findings",
        packageId: "candidate",
        observations: [
          observation,
          {
            ...observation,
            ordinal: 1,
            id: "missing-verifier",
            finding: planFinding,
            finding_ids: ["verifier"],
          },
          {
            ...observation,
            id: "older",
            job_id: "other-writer",
            package_id: "earlier-candidate",
            finding: { ...finding, problem: "Earlier report format." },
            finding_ids: ["older-finding"],
          },
        ],
        findings: [
          {
            id: "verifier",
            problem: planFinding.problem,
            reviewed: true,
            status: "open",
            disposition: planFinding.disposition,
          },
          {
            id: "recording",
            problem: "Recording decision",
            questionChoices: [
              { question: finding.problem, observationId: observation.id },
            ],
            reviewed: false,
            status: "suggested",
            disposition: finding.disposition,
          },
          {
            id: "older-finding",
            problem: "Earlier format",
            reviewed: false,
            status: "suggested",
            disposition: null,
          },
        ],
        work: [],
        questions: [],
        pins: [],
        laneTargets: [],
        existingRepairs: [],
      },
    }),
  );
  await page.goto(path + "#release");
  await page.getByTestId("language-switch").click();
  await page.getByRole("menuitem", { name: "English", exact: true }).click();
  if (reuse) {
    const panel = page.getByTestId("workflow-authoring");
    const row = panel.getByRole("row", { name: /Review reused writing/ });
    await expect(row).toBeVisible();
    await expect(panel).toContainText("from report to rp");
    await expect(panel).toContainText("b".repeat(64));
    await expect(
      row.getByRole("button", { name: "Copy Agent prompt" }),
    ).toHaveCount(reuse === "queued" ? 1 : 0);
    await expect(panel.getByText(/Copy the Agent prompt/)).toHaveCount(
      reuse === "queued" ? 1 : 0,
    );
    if (reuse === "queued") await expect(row).toContainText("Review pending");
    return;
  }
  const writer = page.getByRole("row", {
    name: combined ? /Write and review package/ : /Package writer/,
  });
  if (combined) {
    await expect(
      page.getByRole("row", { name: /Package reviewer/ }),
    ).toHaveCount(0);
    await expect(
      writer.getByRole("button", { name: "Copy Agent prompt" }),
    ).toHaveCount(1);
  }
  await expect(writer).toContainText("BLOCKED");
  await writer.getByRole("button", { name: "Review result" }).click();
  const report = page.getByRole("dialog");
  await expect(
    report.getByText("The entry Skill is ready.", { exact: true }),
  ).toBeVisible();
  await expect(
    report.getByText("Recording needs a decision.", { exact: true }),
  ).toBeVisible();
  await expect(
    report.getByText(finding.problem, { exact: true }),
  ).toBeVisible();
  await expect(
    report.getByText("Evidence due before the affected Run action"),
  ).toBeVisible();
  await expect(
    report.getByRole("button", { name: "Copy Agent prompt" }),
  ).toBeVisible();
  await expect(
    report.getByRole("button", { name: "Preview acceptance" }),
  ).toHaveCount(0);
  await report.getByRole("link", { name: "Open writer findings" }).click();
  const panel = page.getByRole("region", { name: "Findings", exact: true });
  const question = panel.getByRole("article", {
    name: "Recording decision",
  });
  await expect(
    question.getByText("Questionnaire", { exact: true }),
  ).toBeVisible();
  await expect(
    question.getByRole("button", { name: "Draft question" }),
  ).toBeVisible();
  await expect(
    question.getByText(finding.problem, { exact: true }),
  ).toBeHidden();
  await question.getByText("Source reports (1)").click();
  await expect(
    question.getByText(finding.problem, { exact: true }),
  ).toBeVisible();
  await expect(panel.getByText("Earlier format", { exact: true })).toHaveCount(
    0,
  );
  await panel.getByRole("combobox", { name: "Where to act" }).click();
  await page
    .locator(".ant-select-item-option")
    .filter({ hasText: "Questionnaire (1)" })
    .click();
  await expect(question).toBeVisible();
  await expect(
    panel.getByRole("article", { name: "Report verification" }),
  ).toHaveCount(0);
  await panel.getByRole("combobox", { name: "Where to act" }).click();
  await page
    .locator(".ant-select-item-option")
    .filter({ hasText: "All destinations (2)" })
    .click();
  await question.getByRole("button", { name: "Draft question" }).click();
  const draftDialog = page.getByRole("dialog", { name: "Draft question" });
  await expect(draftDialog).toContainText(finding.problem);
  await expect(draftDialog).toContainText("withdraws the current candidate");
  await draftDialog
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  const rule = panel.getByRole("article", { name: "Report verification" });
  await expect(rule.getByText("Workflow map", { exact: true })).toBeVisible();
  await rule.getByRole("checkbox").check();
  await expect(
    panel.getByRole("button", { name: /Dispatch ready work/ }),
  ).toBeDisabled();
  await rule.getByRole("link", { name: "Edit workflow map" }).click();
  await expect(
    page.getByRole("textbox", { name: "Executable behavior" }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "View the related package finding" })
    .click();
  await expect(
    page.getByRole("tab", { name: "Package findings", selected: true }),
  ).toBeVisible();
  await expect(
    panel.getByRole("article", { name: "Recording decision" }).first(),
  ).toBeVisible();
  await panel.getByRole("checkbox", { name: "Include earlier builds" }).check();
  await expect(
    panel.getByRole("article", { name: "Earlier format" }),
  ).toContainText("Still to be decided");
}
