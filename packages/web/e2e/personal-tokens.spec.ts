import { expect, test } from "@playwright/test";

test("a person creates a token, saves its secret once, and revokes it under a base path", async ({
  page,
}, testInfo) => {
  const base = `http://127.0.0.1:${process.env["BADGER_E2E_BASE_PATH_PORT"] ?? "4320"}/badger`;
  const headers = { origin: new URL(base).origin };
  const groupName = "Token " + Date.now();
  const group = await (
    await page.request.post(base + "/api/v1/groups", {
      headers,
      data: { name: groupName },
    })
  ).json();
  const workflowName = "token-access-" + Date.now();
  const created = await page.request.post(base + "/api/v1/workflows", {
    headers,
    data: {
      groupId: group.group.id,
      name: workflowName,
      goal: "Review token access",
      locale: "en",
      intent: "new-skill",
    },
  });
  expect(created.ok()).toBe(true);
  const { workflow } = await created.json();
  const name = "CLI " + Date.now();
  const olderName = name + " backup";
  const older = await page.request.post(base + "/api/v1/me/tokens", {
    headers,
    data: {
      name: olderName,
      scopes: ["engineer"],
      workflowRoles: [{ workflowId: workflow.id, roles: ["Engineer"] }],
    },
  });
  expect(older.ok()).toBe(true);
  await page.goto(`${base}/settings/tokens`);
  await page.getByTestId("language-switch").click();
  await page.getByRole("menuitem", { name: "English" }).click();
  const tokenTab = page.getByRole("tab", { name: "Tokens", exact: true });
  const createTab = page.getByRole("tab", {
    name: "Create token",
    exact: true,
  });
  await expect(tokenTab).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("tab", { name: "Connect your Agent" }),
  ).toBeVisible();
  await expect(
    page.getByText("Tokens let your Agents act with the scopes you choose."),
  ).toHaveCount(0);
  await expect(
    page.getByText(/^Scopes narrow your current roles/u),
  ).toHaveCount(0);

  await createTab.click();
  const form = page.getByRole("tabpanel", {
    name: "Create token",
    exact: true,
  });
  await form.getByLabel("Name", { exact: true }).fill(name);
  const roles = form.getByRole("combobox", { name: "Workflow roles" });
  await roles.click();
  await page
    .locator(".ant-select-item-option")
    .filter({ hasText: workflowName + " · Engineer" })
    .click();
  await roles.press("Escape");
  await form.getByRole("checkbox", { name: "Engineer", exact: true }).check();
  await form.getByRole("button", { name: "Create token", exact: true }).click();
  const secretField = page.getByRole("textbox", { name: "Token secret" });
  await expect(secretField).toBeVisible();
  const secret = await secretField.inputValue();
  const authenticated = await page.request.get(`${base}/api/v1/me`, {
    headers: {
      authorization: `Bearer ${secret}`,
      "x-badger-agent-host": "e2e-agent",
    },
  });
  expect(authenticated.status()).toBe(200);
  await page.getByRole("button", { name: "I have saved the token" }).click();
  await expect(tokenTab).toHaveAttribute("aria-selected", "true");
  await page.reload();
  await expect(secretField).toHaveCount(0);
  const token = page.getByRole("article", { name, exact: true });
  const cards = page.getByRole("article", {
    name: new RegExp("^" + name + "( backup)?$", "u"),
  });
  const disclosure = token.locator("details");
  const summary = token.locator("summary");
  const details = token.getByText("Workflow roles", { exact: true });
  await expect(cards.first()).toHaveAttribute("aria-label", name);
  await expect(details).toBeVisible();
  await expect(token).toContainText("Engineer");
  await summary.press("Space");
  await expect(disclosure).toHaveJSProperty("open", false);
  await expect(details).toBeHidden();
  await summary.press("Enter");
  await expect(details).toBeVisible();

  await token.getByRole("button", { name: "Revoke", exact: true }).click();
  await page.getByRole("button", { name: "Revoke token", exact: true }).click();
  await expect(token).toContainText("Revoked");
  await expect(cards.first()).toHaveAttribute("aria-label", olderName);
  await expect(disclosure).toHaveJSProperty("open", false);
  await expect(details).toBeHidden();
  await summary.click();
  await expect(details).toBeVisible();
  await expect(
    token.getByRole("button", { name: "Revoke", exact: true }),
  ).toHaveCount(0);
  expect(
    (
      await page.request.get(`${base}/api/v1/me`, {
        headers: { authorization: `Bearer ${secret}` },
      })
    ).status(),
  ).toBe(401);
  for (const theme of ["light", "dark"]) {
    await page.goto(`${base}/settings/appearance`);
    await page
      .getByText(theme === "light" ? "Light" : "Dark", { exact: true })
      .click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await page.goto(`${base}/settings/tokens`);
    await expect(token).toContainText("Revoked");
    await expect(disclosure).toHaveJSProperty("open", false);
    await page.waitForLoadState("networkidle");
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`tokens-${theme}.png`),
      fullPage: true,
    });
  }
});
