import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("manages provider keys in Settings without retaining the key in browser storage", async ({ page }) => {
  const label = `Settings fixture ${randomUUID()}`;
  const secret = `fixture-${randomUUID()}-1234`;
  const replacement = `fixture-${randomUUID()}-5678`;
  const submittedLabels: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/settings/providers") {
      submittedLabels.push(request.postDataJSON().label);
    }
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Provider settings" }).click();
  const settings = page.getByRole("dialog");
  await expect(settings.getByText(/model-list access/)).toBeVisible();
  const labelField = settings.getByLabel("Key label");
  const input = settings.getByLabel("OpenAI API key");
  await expect(input).toHaveAttribute("type", "password");
  await labelField.fill(secret);
  await input.fill(secret);
  await settings.getByRole("button", { name: "Add key" }).click();
  await expect(settings.getByRole("alert")).toHaveText("Check the key and its label.");
  await expect(labelField).toHaveValue("");
  await expect(input).toHaveValue("");

  await labelField.fill(label);
  await input.fill(secret);
  await settings.getByRole("button", { name: "Add key" }).click();
  const row = settings.getByRole("listitem").filter({ hasText: label });
  await expect(row.getByText("OpenAI · ••••1234")).toBeVisible();
  expect(submittedLabels).toEqual([label]);
  await expect(input).toHaveValue("");

  await settings.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("heading", { name: "Food price finder", level: 1 })).toBeVisible();
  await page.getByRole("combobox", { name: "Language" }).selectOption("vi");
  await page.getByRole("button", { name: "Cài đặt nhà cung cấp" }).click();
  await row.getByRole("button", { name: "Thay khóa" }).click();
  await settings.getByLabel("Khóa API thay thế").fill(replacement);
  const updated = page.waitForResponse((response) => response.request().method() === "PATCH" && response.ok());
  await settings.getByRole("button", { name: "Lưu khóa thay thế" }).click();
  const { credential } = await (await updated).json();
  await expect(row.getByText("OpenAI · ••••5678")).toBeVisible();

  await page.route("**/api/settings/providers/*/test", (route) => route.fulfill({
    status: 502, json: {
      error: "PROVIDER_AUTH_FAILED",
      credential: { ...credential, testStatus: "failed", lastTestAt: "2026-12-12 10:00:00" },
    },
  }));
  await row.getByRole("button", { name: "Kiểm tra khóa" }).click();
  await expect(settings.getByRole("alert")).toHaveText("OpenAI từ chối khóa hoặc quyền truy cập của khóa.");
  await expect(row.getByText("Thất bại")).toBeVisible();
  const storage = await page.evaluate(() => JSON.stringify({ local: localStorage, session: sessionStorage }));
  expect(storage).not.toContain(secret);
  expect(storage).not.toContain(replacement);

  await row.getByRole("button", { name: "Xóa khóa" }).click();
  await settings.getByRole("button", { name: "Xác nhận xóa" }).click();
  await expect(row).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(settings).not.toBeVisible();
});
