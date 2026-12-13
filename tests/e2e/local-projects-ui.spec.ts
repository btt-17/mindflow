import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { openLocalDatabase } from "../../src/server/local/database.mjs";

test("creates and reopens a saved local project with network access blocked", async ({ page, baseURL }) => {
  const title = `Offline project ${randomUUID()}`;
  const origin = new URL(baseURL!).origin;
  const blocked: string[] = [];
  await page.route("**/*", (route) => {
    const target = new URL(route.request().url());
    if (target.origin === origin) return route.continue();
    blocked.push(target.origin);
    return route.abort();
  });
  await page.goto("/");
  await expect(page.getByText("Demo", { exact: true })).toBeVisible();
  await page.getByLabel("Project name").fill(title);
  const created = page.waitForResponse((response) => response.request().method() === "POST" &&
    new URL(response.url()).pathname === "/api/projects");
  await page.getByRole("button", { name: "Create project" }).click();
  const response = await created;
  expect(response.status()).toBe(201);
  const { project } = await response.json();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page.getByText("No topics in this workspace.")).toBeVisible();

  const database = openLocalDatabase({ MINDFLOW_DATA_DIR: "./test-results/local-db" });
  try {
    database.prepare("INSERT INTO nodes (project_id, id, title, kind, summary) VALUES (?, ?, ?, 'topic', ?)")
      .run(project.id, randomUUID(), "Saved topic", "Stored in SQLite");
  } finally {
    database.close();
  }

  await page.reload();
  await page.getByRole("combobox", { name: "Language" }).selectOption("vi");
  await page.route(`**/api/projects/${project.id}/graph`, (route) => route.fulfill({
    status: 500, json: { error: "LOCAL_INTERNAL_ERROR" },
  }), { times: 1 });
  await page.getByRole("button", { name: title, exact: true }).click();
  const workspace = page.getByRole("region", { name: title });
  await expect(workspace.getByRole("alert")).toContainText("Không tải được đồ thị.");
  await workspace.getByRole("button", { name: "Thử lại" }).click();
  await expect(page.getByRole("heading", { name: title, level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Thêm nút" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Saved topic" })).toBeVisible();
  await page.getByRole("navigation", { name: "Chủ đề" }).getByRole("button", { name: "Saved topic" }).click();
  await expect(page.getByText("Stored in SQLite")).toBeVisible();
  expect(blocked).toEqual([]);
});
