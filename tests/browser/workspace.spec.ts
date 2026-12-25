import { test, expect } from "@playwright/test";

test("sample, focus, stage history, scoring and mobile layout", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByText("Explore fictional examples").click();
  await expect(page.locator(".job")).toHaveCount(3);
  await page.getByLabel("Dismiss message").click();
  if (process.env.CAPTURE_DEMO)
    await page.screenshot({
      path: "docs/screenshot.jpg",
      quality: 92,
      fullPage: true,
    });
  await page.getByRole("button", { name: /Focus/ }).click();
  await expect(page.locator(".job")).toHaveCount(1);
  await page.locator(".job").click();
  await page
    .getByRole("dialog")
    .getByRole("combobox", { name: "Stage" })
    .selectOption("Interview");
  await page.getByText("Save opportunity").click();
  await page.getByRole("button", { name: /Settings/ }).click();
  await page.getByRole("slider", { name: /Backend/ }).fill("0");
  await page.reload();
  await page.getByLabel("Minimum fit").selectOption("75");
  await expect(page.locator(".job")).toHaveCount(0);
  await page.getByText("Show all opportunities").click();
  await page.getByText("Backend Software Engineer", { exact: true }).click();
  await page.getByText("Stage history").click();
  await expect(page.locator("details")).toContainText("Interview");
  await page.getByText("Cancel").click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".job")).toHaveCount(3);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});

test("server authentication, refresh, duplicate edits and disconnect isolation", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByText("Explore fictional examples").click();
  await page.getByRole("button", { name: /Settings/ }).click();
  const token = page.getByLabel("Server access token");
  await token.fill("incorrect");
  await page.getByText("Connect same-origin server").click();
  await expect(page.getByRole("status")).toContainText(
    "Could not authenticate",
  );
  await token.fill("synthetic-test-only");
  await page.getByText("Connect same-origin server").click();
  await expect(page.getByText("Disconnect", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Add opportunity/ }).click();
  await page.getByLabel("Company", { exact: true }).fill("Example Studio");
  await page.getByLabel("Role title").fill("Test Engineer");
  await page.getByText("Save opportunity").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".job")).toHaveCount(1);
  await expect(page.locator(".job")).toContainText("Example Studio");
  await page.getByRole("button", { name: /Add opportunity/ }).click();
  await page.getByLabel("Company", { exact: true }).fill("Example Studio");
  await page.getByLabel("Role title").fill("Test Engineer");
  await page.getByText("Save opportunity").click();
  await expect(page.getByRole("alert")).toContainText("already tracked");
  await page.getByText("Cancel").click();
  await page.getByRole("button", { name: /Sources/ }).click();
  await page.getByLabel("Provider").selectOption("lever");
  await page.getByLabel("Board slug").fill("fixture-team");
  await page.route("**/api/ingest", async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      provider: "lever",
      board: "fixture-team",
    });
    await route.fulfill({
      json: { added: 0, existing: 0, status: "succeeded" },
    });
  });
  await page.getByText("Import roles").click();
  await expect(page.getByRole("status")).toContainText("Imported 0");
  await page.getByRole("button", { name: /Settings/ }).click();
  await page.getByText("Disconnect", { exact: true }).click();
  await page.reload();
  await expect(page.locator(".job")).toHaveCount(3);
  await expect(page.getByText("Example Studio")).toHaveCount(0);
});
