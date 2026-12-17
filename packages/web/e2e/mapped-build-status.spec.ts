import {
  expect,
  test,
  type APIRequestContext,
  type Page,
  type Route,
} from "@playwright/test";

async function createWorkflow(request: APIRequestContext, baseURL?: string) {
  const headers = { origin: new URL(baseURL!).origin };
  const group = await request.post("/api/v1/groups", {
    headers,
    data: { name: "Build status " + Date.now() },
  });
  await expect(group).toBeOK();
  const created = await request.post("/api/v1/workflows", {
    headers,
    data: {
      groupId: (await group.json()).group.id,
      name: "mapped-status-" + Date.now(),
      goal: "Create a report.",
      intent: "new-skill",
      locale: "en",
    },
  });
  await expect(created).toBeOK();
  const { workflow, version } = await created.json();
  const path = "/workflows/" + workflow.id + "/versions/" + version.id;
  const evaluations = `/evaluations?workflow=${workflow.id}&version=${version.id}`;
  return { path, api: "**/api/v1" + path, evaluations, workflow };
}

async function openInEnglish(page: Page, url: string) {
  await page.clock.install();
  await page.goto(url);
  await page.getByTestId("language-switch").click();
  await page.getByRole("menuitem", { name: "English", exact: true }).click();
}

test("a confirmed build recovers from a failed status read and shows the worker error", async ({
  page,
  request,
  baseURL,
}) => {
  const { path, api } = await createWorkflow(request, baseURL);
  await page.route(api + "/working-dossier", async (route) => {
    const dossier = await (await route.fetch()).json();
    await route.fulfill({
      json: {
        ...dossier,
        available: true,
        revision: 1,
        content: {
          ...dossier.content,
          contract: { nodes: {}, outputSchemas: [] },
        },
      },
    });
  });
  let status = "queued";
  let commits = 0;
  let interrupt = false;
  let reads = 0;
  const message = "Decision guide exceeds the size limit";
  await page.route(api + "/package", (route) => {
    reads++;
    if (interrupt) {
      interrupt = false;
      return route.fulfill({
        status: 503,
        json: { error: { message: "Temporary outage" } },
      });
    }
    return route.fulfill({
      json: {
        canGenerate: false,
        package: null,
        jobs: commits
          ? [
              {
                id: "latest-build",
                status,
                error: status === "failed" ? message : null,
              },
              { id: "old-build", status: "failed", error: "Old error" },
            ]
          : [],
      },
    });
  });
  await page.route(api + "/gates/workflow-build/preview", (route) =>
    route.fulfill({
      json: {
        preview: {
          confirmationHash: "approved",
          records: [{ label: "Test preview" }],
        },
        plan: {},
      },
    }),
  );
  await page.route(api + "/gates/workflow-build/commit", async (route) => {
    commits++;
    await route.fulfill({ json: {} });
  });
  await openInEnglish(page, path + "?releaseTab=history#release");
  await page.getByRole("button", { name: "Build candidate" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Build candidate" })
    .click();
  const panel = page.getByTestId("workflow-package");
  const progress = panel
    .getByRole("status")
    .filter({ hasText: "latest-build" });
  await expect(progress).toContainText("Generation queued");
  await expect(progress).not.toContainText("Old error");
  interrupt = true;
  const retrying = panel.getByRole("alert");
  await expect(retrying).toContainText("Retrying automatically");
  await expect(progress).toContainText("Generation queued");
  status = "running";
  await expect(progress).toContainText("Generating package");
  await expect(retrying).toHaveCount(0);
  status = "failed";
  const failure = panel.getByRole("alert").filter({ hasText: "latest-build" });
  await expect(failure).toContainText("Generation failed");
  await expect(failure).toContainText(message);
  await expect(progress).toHaveCount(0);
  const settled = reads;
  await page.clock.fastForward(3_000);
  await expect(failure).toContainText(message);
  expect(reads).toBe(settled);
  expect(commits).toBe(1);
});

test("Proposal retries the first read and follows pending jobs only on the Plan tab", async ({
  page,
  request,
  baseURL,
}) => {
  const { path, api } = await createWorkflow(request, baseURL);
  const detail = await (await request.get("/api/v1" + path)).json();
  let versionReads = 0;
  await page.route(api, (route) => {
    versionReads++;
    return route.fulfill({ json: { ...detail, workflowMapping: false } });
  });
  let reads = 0;
  let status = "queued";
  await page.route(api + "/proposal", (route) => {
    if (++reads === 1) return route.abort();
    return route.fulfill({
      json: {
        proposal: null,
        jobs: [
          { id: "newer", status: "failed" },
          { id: "earlier", status },
        ],
      },
    });
  });
  await openInEnglish(page, path + "#proposal");
  const panel = page.getByTestId("workflow-proposal");
  await expect(panel).toContainText("Initialization queued");
  await expect(panel).not.toContainText("Retrying automatically");
  status = "running";
  await expect(panel).toContainText("Initializing project");
  await page.getByRole("tab", { name: "Package", exact: true }).click();
  await expect(panel).toBeHidden();
  const paused = reads;
  await page.clock.fastForward(3_000);
  expect(reads).toBe(paused);
  status = "cancelled";
  const before = versionReads;
  await page.goBack();
  await expect(panel).toContainText("Initialization cancelled");
  await expect.poll(() => versionReads).toBe(before + 1);
});

test("Evaluations retries status without starting a second job and clears the view on access loss", async ({
  page,
  request,
  baseURL,
}) => {
  const { api, evaluations } = await createWorkflow(request, baseURL);
  let starts = 0;
  let reads = 0;
  let status = "running";
  let outage = false;
  let denied = false;
  await page.route(api + "/evaluations", (route) => {
    if (route.request().method() === "POST") {
      starts++;
      return route.fulfill({ json: {} });
    }
    reads++;
    if (denied) return route.fulfill({ status: 403 });
    if (outage) return route.fulfill({ status: 503 });
    return route.fulfill({
      json: {
        canEvaluate: true,
        currentPackageHash: "evaluated-hash",
        reports: [],
        jobs: starts
          ? [{ id: "eval-001", status, progress: { phase: "package-checks" } }]
          : [],
      },
    });
  });
  await openInEnglish(page, evaluations);
  const start = page.getByRole("button", { name: "Start evaluation" });
  await start.click();
  await page.getByRole("button", { name: "Confirm and start" }).click();
  await expect(start).toBeDisabled();
  outage = true;
  const warning = page.getByText(/Retrying automatically/);
  await expect(warning).toBeVisible();
  await expect(page.getByText(/Checking package and Authoring/)).toBeVisible();
  await expect(start).toBeDisabled();
  status = "cancelled";
  outage = false;
  await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
  await expect(warning).toHaveCount(0);
  await expect(start).toBeEnabled();
  expect(starts).toBe(1);

  await start.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  denied = true;
  await page.clock.fastForward(10_000);
  await expect(page.getByText(/outside your roles/)).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText("evaluated-hash")).toHaveCount(0);
  const stopped = reads;
  await page.clock.fastForward(20_000);
  expect(reads).toBe(stopped);
  expect(starts).toBe(1);
});

test("an explicit refresh supersedes a slow read and keeps a failed confirmation on its own version", async ({
  page,
  request,
  baseURL,
}) => {
  const { api, evaluations, workflow } = await createWorkflow(request, baseURL);
  const next = await request.post(`/api/v1/workflows/${workflow.id}/versions`, {
    headers: { origin: new URL(baseURL!).origin },
    data: { revision: workflow.revision, semanticVersion: "2.0.0" },
  });
  await expect(next).toBeOK();
  const snapshot = (hash: string) => ({
    currentPackageHash: hash,
    canEvaluate: true,
    jobs: [],
    reports: [],
  });
  let slow: Route | undefined;
  let reads = 0;
  let starts = 0;
  await page.route(api + "/evaluations", (route) => {
    if (route.request().method() === "POST") {
      starts++;
      return route.fulfill({
        status: 409,
        json: { error: { message: "Review the new package." } },
      });
    }
    if (++reads === 2) {
      slow = route;
      return;
    }
    return route.fulfill({
      json: snapshot(reads === 1 ? "original-hash" : "current-hash"),
    });
  });
  await openInEnglish(page, evaluations);
  await page.getByRole("button", { name: "Start evaluation" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Confirm and start" }).click();
  const failure = page.getByText("Review the new package.");
  await expect(failure).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  await page.clock.fastForward(10_000);
  await expect.poll(() => reads).toBe(2);
  await page.clock.fastForward(10_000);
  await expect(
    page.getByRole("region", { name: "Current assembled package" }),
  ).toContainText("original-hash");
  expect(reads).toBe(2);
  await page.getByRole("button", { name: "Reload records" }).click();
  await expect(page.getByText("current-hash")).toBeVisible();
  await slow!.fulfill({ json: snapshot("stale-hash") });
  await expect(page.getByText("current-hash")).toBeVisible();
  await expect(failure).toBeVisible();
  await page
    .getByRole("region", { name: "Evaluation selection" })
    .getByRole("combobox", { name: "Version", exact: true })
    .click();
  await page
    .locator(".ant-select-dropdown:visible")
    .getByText(/2\.0\.0/)
    .click();
  await expect(page.getByText(/Assemble the current package/)).toBeVisible();
  await expect(page.getByText("current-hash")).toHaveCount(0);
  await expect(failure).toHaveCount(0);
  expect(starts).toBe(1);
});
