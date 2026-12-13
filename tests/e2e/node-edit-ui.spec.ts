import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("adds and edits nodes with keyboard, reloads conflicts and persists saved changes", async ({ page, baseURL }) => {
  const title = `Editor ${randomUUID()}`;
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Add node" })).toHaveCount(0);
  await page.getByLabel("Project name").fill(title);
  const projectRequest = page.waitForResponse((response) =>
    response.request().method() === "POST" && new URL(response.url()).pathname === "/api/projects");
  await page.getByRole("button", { name: "Create project" }).click();
  const { project } = await (await projectRequest).json();

  await page.getByRole("button", { name: "Add node" }).click();
  const inspector = page.getByRole("complementary", { name: "Node details" });
  const nodeTitle = inspector.getByLabel("Node title");
  await expect(nodeTitle).toBeFocused();
  await nodeTitle.fill("Original node");
  await nodeTitle.press("Enter");
  await expect(inspector.getByRole("heading", { name: "Original node" })).toBeVisible();
  await inspector.getByRole("button", { name: "Edit node" }).click();
  await nodeTitle.fill("Renamed node");
  await inspector.getByLabel("Node summary").fill("Saved details");
  await inspector.getByLabel("Node type").selectOption("idea");

  const origin = new URL(baseURL!).origin;
  const session = await page.request.post("/api/local/session", { headers: { origin } });
  const { csrfToken } = await session.json();
  const concurrent = await page.request.post(`/api/projects/${project.id}/graph/operations`, {
    headers: { origin, "x-mindflow-csrf": csrfToken },
    data: { baseRevision: 1, requestId: randomUUID(), operations: [
      { type: "create_node", tempId: "tmp:other", title: "Concurrent note", summary: "", kind: "topic", status: "active" },
    ] },
  });
  expect(concurrent.status()).toBe(200);

  const save = inspector.getByRole("button", { name: "Save node" });
  await save.click();
  await expect(inspector.getByRole("alert")).toContainText("The graph changed.");
  await expect(page.getByRole("navigation", { name: "Topics" }).getByRole("button", { name: "Concurrent note" })).toBeVisible();
  await expect(nodeTitle).toHaveValue("Renamed node");
  await save.click();
  await expect(inspector.getByRole("heading", { name: "Renamed node" })).toBeVisible();
  await expect(inspector.getByText("Saved details")).toBeVisible();

  await page.reload();
  await page.getByRole("combobox", { name: "Language" }).selectOption("vi");
  await page.getByRole("button", { name: title }).click();
  await page.getByRole("navigation", { name: "Chủ đề" }).getByRole("button", { name: "Renamed node" }).click();
  const localized = page.getByRole("complementary", { name: "Chi tiết nút" });
  await expect(localized.getByText("Saved details")).toBeVisible();
  await expect(localized.getByRole("button", { name: "Sửa nút" })).toBeVisible();
});
