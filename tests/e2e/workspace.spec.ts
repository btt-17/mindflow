import { expect, test } from "@playwright/test";

test("explores the labeled demo and empty workspace in both languages", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Food price finder", level: 1 })).toBeVisible();
  await expect(page.getByText("Demo", { exact: true })).toBeVisible();
  const topics = page.getByRole("navigation", { name: "Topics" });
  await topics.getByRole("button", { name: "Experience" }).click();
  const inspector = page.getByRole("complementary", { name: "Node details" });
  await expect(inspector.getByRole("heading", { name: "Experience" })).toBeVisible();
  await inspector.getByRole("button", { name: /Price data/ }).click();
  await expect(inspector.getByRole("heading", { name: "Price data" })).toBeVisible();
  const budget = page.getByRole("group", { name: "Budget" });
  await budget.press("Enter");
  await expect(inspector.getByRole("heading", { name: "Budget" })).toBeVisible();
  const initialPosition = await budget.getAttribute("style");
  await page.getByRole("button", { name: "Auto-layout" }).click();
  await expect(page.getByRole("button", { name: "Auto-layout" })).toBeEnabled();
  await expect(budget).not.toHaveAttribute("style", initialPosition ?? "");
  await expect(page.getByText("Could not arrange the graph.")).toHaveCount(0);
  await page.getByRole("combobox", { name: "Language" }).selectOption("vi");
  await expect(page.locator("html")).toHaveAttribute("lang", "vi");
  await expect(page.getByRole("heading", { name: "Tìm giá món ăn", level: 1 })).toBeVisible();
  await page.getByRole("button", { name: "Không gian trống" }).click();
  await expect(page.getByText("Không gian này chưa có chủ đề.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => document.documentElement.clientWidth),
  );
});
