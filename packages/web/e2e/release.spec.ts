import { expect, test } from "@playwright/test";
import { createServer, type AddressInfo } from "node:net";
import path from "node:path";
import { startTestService } from "../../server/src/testing/index.js";
import { engineer, owner } from "../../server/test/fixtures/planning.js";
import { assembledFixture } from "../../server/test/fixtures/evaluations.js";

test("evaluate, approve, publish and inspect the same release after an interrupted approval", async ({
  browser,
}) => {
  test.setTimeout(180000);
  const port = await new Promise<number>((resolve, reject) => {
    const socket = createServer();
    socket.once("error", reject);
    socket.listen(0, "127.0.0.1", () => {
      const value = (socket.address() as AddressInfo).port;
      socket.close(() => resolve(value));
    });
  });
  const service = await startTestService({
    initialTime: new Date().toISOString(),
    environment: {
      BADGER_PORT: String(port),
      BADGER_WEB_DIR: path.resolve("dist"),
      BADGER_BOOTSTRAP_ADMINISTRATORS: "admin@example.com",
      BADGER_ALLOWED_ORIGINS: "http://localhost,http://127.0.0.1:" + port,
    },
  });
  const open = async (person: typeof engineer, route: string) => {
    const page = await browser.newPage({
      extraHTTPHeaders: { "x-badger-test-person": JSON.stringify(person) },
    });
    await page.goto(service.baseUrl + route);
    await page.getByTestId("language-switch").click();
    await page.getByRole("menuitem", { name: "English", exact: true }).click();
    return page;
  };
  try {
    const fixture = await assembledFixture(service);
    const { workflow, version, assembled, base, call } = fixture;
    const release = await open(owner, base + "#review-publication");
    const approve = release.getByRole("button", {
      name: "Preview review approval",
      exact: true,
    });
    const publish = release.getByRole("button", {
      name: "Preview publication",
      exact: true,
    });
    await expect(approve).toBeDisabled();
    await expect(publish).toBeDisabled();
    const evaluation = await open(
      engineer,
      "/evaluations?workflow=" + workflow.id + "&version=" + version.id,
    );
    await evaluation
      .getByRole("button", { name: "Start evaluation", exact: true })
      .click();
    const confirmation = evaluation.getByRole("dialog");
    await expect(confirmation).toContainText(assembled.packageHash);
    const queued = evaluation.waitForResponse(
      (response) =>
        response.url().endsWith("/evaluations") &&
        response.request().method() === "POST",
    );
    await confirmation
      .getByRole("button", { name: "Confirm and start" })
      .click();
    expect((await queued).status()).toBe(202);
    expect((await service.worker().runOnce())?.status).toBe("succeeded");
    await expect(evaluation.getByTestId("evaluation-report")).toBeVisible({
      timeout: 20000,
    });
    await evaluation.close();
    await release.reload();
    await approve.click();
    const dialog = release.getByRole("dialog");
    await expect(dialog).toContainText(assembled.packageHash);
    const commits: string[] = [];
    release.on("request", (request) => {
      if (request.url().endsWith("/review/approve"))
        commits.push(request.postDataJSON().requestId);
    });
    service.failNextTransaction("40001", "outbox");
    const failed = release.waitForResponse((response) =>
      response.url().endsWith("/review/approve"),
    );
    const confirm = dialog.getByRole("button", { name: "Confirm approval" });
    await confirm.click();
    expect((await failed).status()).toBe(503);
    expect(
      (await call(base + "/review", "GET", undefined, owner)).reviews,
    ).toEqual([]);
    expect(commits).toHaveLength(1);
    await confirm.click();
    await expect(dialog).toBeHidden();
    expect(commits).toEqual([commits[0], commits[0]]);
    await publish.click();
    await expect(dialog).toContainText(assembled.packageHash);
    await dialog.getByRole("button", { name: "Confirm publication" }).click();
    await expect(dialog).toBeHidden();
    const inspect = release.getByRole("button", {
      name: "Inspect package",
      exact: true,
    });
    await inspect.click();
    await expect(dialog).toContainText(assembled.packageHash);
    await expect(dialog).toContainText("SHA-256");
    const verified = await call(base + "/review", "GET", undefined, owner);
    expect(verified.reviews).toHaveLength(1);
    expect(verified.publications).toEqual([
      expect.objectContaining({
        packageHash: assembled.packageHash,
        reviewId: verified.reviews[0].id,
      }),
    ]);
    await release.close();
  } finally {
    await service.close();
  }
});
