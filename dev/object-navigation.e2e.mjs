import { test, expect } from "./ui-fixture.mjs";
const work = (page) => page.locator(".workspace:not([hidden])");
const button = (root, name) => root.getByRole("button", { name, exact: true });
async function orders(page, bridge) {
  const calls = [];
  const invoke = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (cmd === "run") calls.push({ id: args.id, ...args.request });
    return invoke(cmd, args);
  };
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  await work(page)
    .getByRole("gridcell", { name: "Q-10001", exact: true })
    .click();
  await expect(button(page.locator(".source-tree"), "customers")).toBeVisible();
  return calls;
}

test("빠른 전환에서 불러온 객체 열기, 기존 탭 복귀, 검색어를 탐색기에 이어 쓰기", async ({
  page,
  bridge,
}) => {
  const calls = await orders(page, bridge);
  const w = work(page),
    input = page.getByRole("dialog").getByRole("combobox");
  const before = calls.length;
  await page.keyboard.press("ControlOrMeta+p");
  await input.fill("mysql customers");
  await expect(page.getByRole("dialog").getByRole("option")).toHaveCount(1);
  expect(calls).toHaveLength(before);
  await input.press("Enter");
  await expect(w.getByRole("grid")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(w.locator(".current-cell")).toHaveText("2");
  expect(calls.slice(before)).toMatchObject([
    {
      action: "browse",
      id: "demo-13306",
      database: "quarry_demo",
      object: "customers",
    },
  ]);
  await page.keyboard.press("ControlOrMeta+p");
  await input.fill("orders");
  await expect(page.getByRole("dialog").getByRole("option")).toHaveCount(1);
  await input.press("Enter");
  await expect(w.getByRole("grid")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(w.locator(".current-cell")).toHaveText("김민서");
  await page.keyboard.press("ControlOrMeta+b");
  await page.keyboard.press("ControlOrMeta+p");
  await input.fill("maria orders");
  await input.press("ControlOrMeta+k");
  const tree = page.getByRole("combobox", { name: "소스 및 객체 검색" });
  await expect(tree).toBeFocused();
  await expect(tree).toHaveValue("maria orders");
  expect(calls).toHaveLength(before + 1);
});

test("같은 이름의 DB 두 곳에서 경로의 DB만 검색하고 기본 쿼리는 별도 실행", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const calls = await orders(page, bridge);
  const w = work(page);
  const maria = page
    .locator(".source")
    .filter({ has: button(page, "Local MariaDB") });
  await button(maria, "Local MariaDB").click();
  await expect(button(maria, "customers")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+b");
  const path = button(w, "quarry_demo에서 객체 열기");
  await path.click();
  const search = page.getByRole("combobox", { name: "현재 DB의 객체 검색" });
  await search.fill("customer");
  await expect(page.getByRole("dialog").getByRole("option")).toHaveCount(1);
  await expect(page.getByRole("dialog")).toContainText("Local MySQL");
  await search.press("Escape");
  await expect(path).toBeFocused();
  const before = calls.length;
  await path.press("Enter");
  await search.fill("customers");
  await search.press("Alt+Enter");
  const editor = w.getByLabel("쿼리 편집기");
  await expect(editor).toBeFocused();
  await expect(w.locator(".crumb")).toHaveText("Local MySQL");
  await expect(editor).toContainText("customers");
  expect(
    calls.slice(before).filter((c) => ["execute", "browse"].includes(c.action)),
  ).toHaveLength(0);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(w.getByRole("grid")).toBeVisible();
  expect(calls.filter((c) => c.action === "execute")).toMatchObject([
    {
      id: "demo-13306",
      database: "quarry_demo",
      query: "SELECT *\nFROM `customers`\nLIMIT 100;",
    },
  ]);
  await page.keyboard.press("ControlOrMeta+p");
  const quick = page.getByRole("dialog").getByRole("combobox");
  await quick.fill("maria customers");
  await quick.press("Alt+Enter");
  await expect(w.locator(".crumb")).toHaveText("Local MariaDB");
  await expect(editor).toBeFocused();
  await expect(editor).toContainText("customers");
  expect(calls.filter((c) => c.action === "execute")).toHaveLength(1);
});

test("빠른 전환에서 같은 이름의 표별 버튼으로 해당 연결의 쿼리만 준비", async ({
  page,
  bridge,
}) => {
  const calls = await orders(page, bridge);
  const maria = page
    .locator(".source")
    .filter({ has: button(page, "Local MariaDB") });
  await button(maria, "Local MariaDB").click();
  await expect(button(maria, "customers")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+p");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").fill("customers");
  await expect(dialog.getByRole("option")).toHaveCount(2);
  await dialog
    .getByRole("button", { name: /customers.*Local MariaDB.*기본 쿼리 열기/ })
    .click();
  const w = work(page);
  await expect(w.locator(".crumb")).toHaveText("Local MariaDB");
  await expect(w.getByLabel("쿼리 편집기")).toBeFocused();
  await expect(w.getByLabel("쿼리 편집기")).toContainText("customers");
  expect(calls.filter((c) => c.action === "execute")).toHaveLength(0);
});
