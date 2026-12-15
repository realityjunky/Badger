import { expect, test } from "@playwright/test";

test("a confirmed build shows progress and the worker error on the Package tab", async ({
  page,
  request,
  baseURL,
}) => {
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
  const api = "**/api/v1" + path;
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
  let confirmed = false;
  const message = "Decision guide exceeds the size limit";
  await page.route(api + "/package", (route) =>
    route.fulfill({
      json: {
        canGenerate: false,
        package: null,
        jobs: confirmed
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
    }),
  );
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
    confirmed = true;
    await route.fulfill({ json: {} });
  });
  await page.goto(path + "?releaseTab=history#release");
  await page.getByTestId("language-switch").click();
  await page.getByRole("menuitem", { name: "English", exact: true }).click();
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
  status = "running";
  await expect(progress).toContainText("Generating package");
  status = "failed";
  const failure = panel.getByRole("alert").filter({ hasText: "latest-build" });
  await expect(failure).toContainText("Generation failed");
  await expect(failure).toContainText(message);
  await expect(progress).toHaveCount(0);
});
