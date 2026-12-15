import { expect, test } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });

async function openTable(page, bridge, engine, name) {
  const profile = (await bridge.invoke("add_demos")).find(
    (item) => item.engine === engine,
  );
  const requests = [];
  const invoke = bridge.invoke;
  bridge.invoke = (command, args) => {
    if (command === "run") requests.push(args.request);
    return invoke(command, args);
  };
  await page.goto("/");
  await button(page, "다크 테마로 전환").click();
  const tree = page.locator(".source-tree");
  await button(tree, profile.name).click();
  await button(tree, engine === "postgresql" ? "public." + name : name).click();
  const work = page.locator(".workspace:not([hidden])");
  await expect(work.getByRole("gridcell").first()).toBeVisible();
  const field = work.getByLabel("필터 조건");
  const list = work.getByRole("listbox", { name: "필터 제안" });
  requests.length = 0;
  await page.keyboard.press("ControlOrMeta+l");
  await expect(field).toBeFocused();
  return { work, field, list, requests };
}

async function snap(page, name) {
  if (!process.env.QUARRY_SNAPSHOTS) return;
  await page.mouse.move(1, 1);
  await page.evaluate(() => document.fonts.ready);
  const { x, y, width, height } = await page
    .locator(".workspace:not([hidden])")
    .boundingBox();
  await page.screenshot({
    path: "/tmp/quarry-filter-" + name + ".png",
    clip: { x, y, width, height: Math.min(height, 366) },
    animations: "disabled",
  });
}

for (const engine of ["mariadb", "mysql", "sqlserver", "postgresql"]) {
  test(
    engine + " · 표에서 열과 IS NOT NULL 자동 완성 후 Enter로 조회",
    async ({ page, bridge }) => {
      if (engine === "mariadb")
        await page.setViewportSize({ width: 1120, height: 740 });
      const { work, field, list, requests } = await openTable(
        page,
        bridge,
        engine,
        "order_items",
      );
      const grid = work.getByRole("grid");
      const top = (await grid.boundingBox()).y;
      await field.press("ControlOrMeta+j");
      await expect(list).toContainText("PK");
      await expect(list).toContainText("unit_price");
      await expect(list.getByRole("option")).toHaveCount(5);
      await expect(list).toBeInViewport({ ratio: 1 });
      if (engine === "mariadb") await snap(page, "columns");
      await field.press("ArrowDown");
      await expect(list.locator('[aria-selected="true"]')).toContainText(
        "order_id",
      );
      await field.press("Escape");
      await expect(list).toBeHidden();
      await expect(field).toBeFocused();

      await field.pressSequentially("id is not", {
        delay: engine === "mariadb" ? 130 : 0,
      });
      await expect(list.getByRole("option")).toHaveCount(1);
      await expect(list).toContainText("NULL");
      const bar = await work.locator(".filter").boundingBox();
      expect((await list.boundingBox()).y).toBeGreaterThanOrEqual(
        bar.y + bar.height,
      );
      await expect(field.locator(".query-keyword")).toHaveText(["is", "not"]);
      await expect(field.locator(".query-name")).toHaveText("id");
      await expect(field.locator(".query-keyword").first()).toHaveCSS(
        "color",
        "rgb(255, 123, 114)",
      );
      if (engine === "mariadb") await snap(page, "is-not");
      await field.press("Tab");
      await expect(field).toHaveText("id is not NULL");
      await page.keyboard.insertText(" AND ord");
      await expect(
        list.getByRole("option", { name: /order_id.*int/i }),
      ).toBeVisible();
      await field.press("Enter");
      await expect(field).toHaveText("id is not NULL AND order_id");
      await page.keyboard.insertText(" = 2");
      await expect(field.locator(".query-number").last()).toHaveText("2");
      await expect(field.locator(".query-operator")).toHaveText("=");
      await expect(work.getByText("미적용")).toBeVisible();
      expect((await grid.boundingBox()).y).toBe(top);
      expect(requests).toEqual([]);
      await field.press("Enter");
      await expect(work.locator(".result-count")).toHaveText("2행");
      expect(requests).toMatchObject([
        { action: "browse", filter: "id is not NULL AND order_id = 2" },
      ]);
      await expect(work.getByText("적용됨")).toBeVisible();
      const order = grid.locator('[data-grid-row="1"][data-grid-col="1"]');
      await order.click();
      await page.keyboard.press("ControlOrMeta+l");
      await page.keyboard.insertText("prod");
      await expect(list).toContainText("product_id");
      await field.press("Escape");
      await expect(field).toHaveText("prod");
      await expect(field).toBeFocused();
      await field.press("Escape");
      await expect(field).toHaveText("id is not NULL AND order_id = 2");
      await expect(grid).toBeFocused();
      await expect(order).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("ArrowRight");
      const product = grid.locator('[data-grid-row="1"][data-grid-col="2"]');
      await expect(product).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("ControlOrMeta+l");
      await page.keyboard.press("Escape");
      await expect(grid).toBeFocused();
      await expect(product).toHaveAttribute("aria-selected", "true");
      expect(requests).toHaveLength(1);
    },
  );
}

test("함수 입력 위치에서 열 완성, 한글 문자열 강조, 다른 표로 전환하고 돌아오기", async ({
  page,
  bridge,
}) => {
  const { work, field, list, requests } = await openTable(
    page,
    bridge,
    "mysql",
    "orders",
  );
  await field.pressSequentially("low");
  await expect(list).toContainText("LOWER");
  await field.press("Tab");
  await expect(field).toHaveText("LOWER(text)");
  await page.keyboard.insertText("cus");
  await expect(list).toContainText("customer");
  await field.press("Tab");
  await field.press("Tab");
  await page.keyboard.insertText(" = '김민서'");
  await expect(field).toHaveText("LOWER(customer) = '김민서'");
  await expect(field.locator(".query-function")).toHaveText("LOWER");
  await expect(field.locator(".query-string")).toHaveText("'김민서'");
  expect(requests).toHaveLength(0);
  await button(page.locator(".source-tree"), "order_items").click();
  await expect(button(work, "quantity")).toBeVisible();
  await button(work, "필터 어시스트").click();
  await expect(list).toContainText("quantity");
  await expect(list).not.toContainText("customer");
  await button(page.locator(".tabstrip"), "orders").click();
  await expect(field).toHaveText("LOWER(customer) = '김민서'");
  await field.press("Enter");
  await expect(work.getByText("적용됨")).toBeVisible();
  await expect(
    work.getByRole("gridcell", { name: "김민서", exact: true }).first(),
  ).toBeVisible();
});

test("좁은 라이트 화면 · 수동 호출, 긴 조건과 문자열, 빈 페이지에서도 열 제안", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const { work, field, list, requests } = await openTable(
    page,
    bridge,
    "mysql",
    "orders",
  );
  await button(page, "환경 설정").click();
  await button(page, "수동 호출만").click();
  await button(page, "Light Modern 2026").click();
  await button(page, "완료").click();
  await field.click();
  await page.keyboard.insertText("status = 'paid' AND id < 0");
  await expect(field.locator(".query-string")).toHaveCSS(
    "color",
    "rgb(10, 48, 105)",
  );
  await field.press("Enter");
  await expect(
    work.getByText("조건과 일치하는 결과가 없습니다."),
  ).toBeVisible();
  await page.keyboard.press("ControlOrMeta+l");
  await page.keyboard.insertText(
    "status = 'paid' AND\n" + "id > 1 AND ".repeat(12) + "tot",
  );
  await expect(field.locator(".cm-line")).toHaveCount(1);
  await expect(field).toContainText("paid' AND id");
  await expect
    .poll(() => field.evaluate((el) => el.parentElement.scrollLeft))
    .toBeGreaterThan(0);
  await expect(list).toBeHidden();
  await button(work, "필터 어시스트").click();
  await expect(list).toContainText("total_krw");
  await expect(list).toBeInViewport({ ratio: 1 });
  await list.getByRole("option", { name: /total_krw/ }).click();
  await expect(field).toHaveText(/AND total_krw$/);
  await field.press("Escape");
  await page.keyboard.press("ControlOrMeta+l");
  await page.keyboard.insertText("status = 'paid' AND ");
  await field.press("Control+Space");
  await expect(list).toContainText("order_no");
  await snap(page, "light");
  expect(requests).toHaveLength(1);
});

test("MongoDB · 표의 FILTER 필드와 연산자를 JSON으로 완성해 적용", async ({
  page,
  bridge,
}) => {
  const { work, field, list, requests } = await openTable(
    page,
    bridge,
    "mongodb",
    "orders",
  );
  await field.pressSequentially("tot");
  await expect(list).toContainText("total");
  await field.press("Tab");
  await expect(field).toHaveText('{"total": }');
  await field.pressSequentially('{"$gt');
  await expect(list).toContainText("$gte");
  await list.getByRole("option", { name: /\$gte/ }).click();
  await page.keyboard.insertText("12000");
  await expect(field).toHaveText('{"total": {"$gte": 12000}}');
  await expect(field.locator(".query-name")).toHaveText('"total"');
  await expect(field.locator(".query-operator")).toHaveText('"$gte"');
  await expect(field.locator(".query-number")).toHaveText("12000");
  expect(requests).toEqual([]);
  await field.press("Enter");
  await expect(work.getByText("적용됨")).toBeVisible();
  expect(JSON.parse(requests[0].filter)).toEqual({ total: { $gte: 12000 } });
});
