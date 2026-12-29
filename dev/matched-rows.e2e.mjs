import { test, expect } from "./ui-fixture.mjs";

async function orders(page, bridge) {
  await bridge.invoke("add_demos");
  await page.goto("/");
  const tree = page.locator(".source-tree");
  await tree.getByRole("button", { name: "Local MySQL", exact: true }).click();
  await tree.getByRole("button", { name: "orders", exact: true }).click();
  const work = page.locator(".workspace:not([hidden])");
  const grid = work.getByRole("grid");
  await expect(grid.getByText("Q-10001", { exact: true })).toBeVisible();
  return {
    work,
    grid,
    field: work.getByLabel("현재 페이지에서 찾기", { exact: true }),
    dialog: work.getByRole("dialog", { name: "일치 행 복사" }),
    copy: work.getByRole("button", { name: "일치 행 복사", exact: true }),
  };
}

test("찾기를 연 채 마지막 행으로 이동해 복사하고 열 메뉴에서 표로 복귀", async ({
  page,
  bridge,
  readClipboard,
}) => {
  const { work, grid, field } = await orders(page, bridge);
  await grid.press("ControlOrMeta+f");
  await field.fill("paid");
  await field.press("Enter");
  await field.press("Enter");
  await expect(grid.locator(".current-cell mark")).toHaveText("paid");
  await expect(grid.locator('[data-found][data-grid-row="0"]')).toHaveText(
    "paid",
  );
  await grid.getByText("Q-10010", { exact: true }).click();
  await page.keyboard.press("ControlOrMeta+ArrowDown");
  const current = grid.locator(".current-cell");
  await expect(current).toHaveText("Q-10100");
  await expect(current).toBeInViewport({ ratio: 0.98 });
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(readClipboard).toBe("Q-10100");

  const header = grid.getByRole("columnheader", {
    name: "total_krw",
    exact: true,
  });
  await header.hover();
  await header.getByRole("button", { name: "total_krw 열 작업" }).click();
  const menu = work.getByRole("menu", { name: "열 작업" });
  await expect(menu).toBeVisible();
  const rect = await header.boundingBox();
  expect((await menu.boundingBox()).y).toBeGreaterThanOrEqual(
    rect.y + rect.height,
  );
  await page.keyboard.press("Escape");
  await expect(grid).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(current).toHaveText("Q-10099");
  await page.keyboard.press("Escape");
  await expect(grid.locator("[data-found]")).toHaveCount(0);
});

test("선택한 열 안에서 일치하는 행의 주문 번호와 금액만 표 순서로 복사", async ({
  page,
  bridge,
  readClipboard,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const invoke = bridge.invoke;
  const pages = [];
  bridge.invoke = async (cmd, args) => {
    const out = await invoke(cmd, args);
    if (args?.request?.action === "browse") pages.push(out);
    return out;
  };
  const { work, grid, field, dialog, copy } = await orders(page, bridge);
  await grid.getByText("paid", { exact: true }).first().click();
  await page.keyboard.press("ControlOrMeta+f");
  await work.getByRole("button", { name: "선택 열만" }).click();
  await field.fill("paid");
  const checkbox = (name) =>
    dialog.getByRole("checkbox", { name, exact: true });
  for (let i = 0; i < 2; i++) {
    if (i) {
      await field.press("Alt+PageDown");
      await expect(grid.getByText("Q-10101", { exact: true })).toBeVisible();
    }
    await copy.click();
    await expect(
      dialog.getByRole("button", { name: "복사", exact: true }),
    ).toBeDisabled();
    await checkbox("total_krw").check();
    await checkbox("order_no").check();
    await checkbox("열 이름 포함").check();
    const { columns, rows } = pages[i];
    const col = (row, name) => row[columns.findIndex((c) => c.name === name)];
    const expected = rows
      .filter((row) => col(row, "status") === "paid")
      .map((row) => col(row, "order_no") + "\t" + col(row, "total_krw"));
    await dialog
      .getByRole("button", { name: expected.length + "행 × 2열 복사" })
      .click();
    await expect
      .poll(readClipboard)
      .toBe(["order_no\ttotal_krw", ...expected].join("\n"));
    await expect(field).toBeFocused();
  }
  await field.fill("missing");
  await expect(copy).toBeDisabled();
  await expect(grid.locator("[data-found]")).toHaveCount(0);
  await expect(grid.locator(".current-cell")).toHaveCount(0);
  expect(pages).toHaveLength(2);
});

test("일치 셀 중복과 동명 열 · 키보드로 선택한 열의 원문과 TSV 보호 유지", async ({
  page,
  bridge,
  readClipboard,
}) => {
  const { work, grid, field, dialog, copy } = await orders(page, bridge);
  await work.getByRole("button", { name: "콘솔 열기", exact: true }).click();
  const editor = work.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+a");
  await page.keyboard
    .insertText(`SELECT 'paid' AS state, 'PAID' AS detail, 'private' AS code,
      '=one\ttwo' AS code,
      CAST('-9007199254740993.0300' AS DECIMAL(23,4)) AS amount
    UNION ALL SELECT 'unpaid', 'other', 'private', 'skip', 7
    UNION ALL SELECT 'refund', 'paid', 'private', NULL, 3;`);
  await editor.press("ControlOrMeta+Enter");
  const amount = grid.getByText("-9007199254740993.0300", { exact: true });
  await amount.click({ button: "right" });
  await work.getByRole("menuitemcheckbox", { name: "천 단위 구분" }).click();
  await grid.getByText("-9,007,199,254,740,993.0300", { exact: true }).click();
  await grid.press("ControlOrMeta+f");
  await field.fill("paid");
  await work.getByTitle("셀 전체 일치", { exact: true }).click();
  await expect(grid.locator("[data-found]")).toHaveCount(3);
  await field.press("ControlOrMeta+Shift+c");
  await expect(dialog).toContainText("3행 중 2행");
  await expect(dialog.getByRole("checkbox", { name: "state" })).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowUp");
  await expect(dialog.getByRole("checkbox", { name: "code_2" })).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  await expect
    .poll(readClipboard)
    .toBe(`"'=one\ttwo"\t-9007199254740993.0300\nNULL\t3.0000`);
  await expect(field).toBeFocused();
  await copy.click();
  await page.keyboard.press("Escape");
  await expect(field).toBeFocused();
  await field.press("Enter");
  await expect(grid.locator(".current-cell")).toHaveText("PAID");
  await work.getByRole("button", { name: "열 이름", exact: true }).click();
  await expect(copy).toHaveCount(0);
  await expect(grid.locator("[data-found]")).toHaveCount(0);
});
