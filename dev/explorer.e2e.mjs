import { test, expect } from "./ui-fixture.mjs";

test("탐색기 · 로컬 검색, 방향키 탐색, 접어 둔 소스에서 테이블 열기", async ({
  page,
  bridge,
}) => {
  const profiles = await bridge.invoke("add_demos");
  const mysql = profiles.find((p) => p.engine === "mysql");
  const reads = [];
  const invoke = bridge.invoke;
  bridge.invoke = (command, args) => {
    if (command === "run") reads.push(args.id);
    return invoke(command, args);
  };
  await page.goto("/");
  const tree = page.locator(".source-tree");
  const source = tree.getByRole("button", { name: mysql.name, exact: true });
  const orders = tree.getByRole("button", { name: "orders", exact: true });
  const search = page.getByRole("combobox", { name: "소스 및 객체 검색" });
  const options = page
    .getByRole("listbox", { name: "검색 결과" })
    .getByRole("option");
  await expect(source).toHaveAttribute("aria-expanded", "false");

  await page.keyboard.press("ControlOrMeta+k");
  await expect(search).toBeFocused();
  await search.fill("orders");
  await expect(page.getByText("검색 결과가 없습니다")).toBeVisible();
  await search.fill("mysql");
  await expect(options).toHaveCount(1);
  expect(reads).toEqual([]);
  await search.press("Enter");
  await expect(orders).toBeVisible();
  await expect(source).toBeFocused();
  await source.press("ArrowRight");
  await expect(tree.locator(".branch .node").first()).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(orders).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await expect(orders).toBeVisible();
  await source.click();
  await expect(source).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("ControlOrMeta+k");
  await search.fill("order");
  await expect(options).toHaveCount(2);
  await search.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await search.press("ArrowUp");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(source).toHaveAttribute("aria-expanded", "false");
  await search.fill("mysql orders");
  await expect(options).toHaveCount(1);
  if (process.env.QUARRY_SNAPSHOTS)
    await page.screenshot({ path: "/tmp/quarry-explorer.png" });
  await search.press("Enter");
  await expect(orders).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("gridcell", { name: "Q-10001", exact: true }),
  ).toBeVisible();
  expect([...new Set(reads)]).toEqual([mysql.id]);
});
