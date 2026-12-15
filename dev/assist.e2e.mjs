import { expect, test } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });
async function consoleFor(page, bridge, engine) {
  const p = (await bridge.invoke("add_demos")).find(
    (item) => item.engine === engine,
  );
  const calls = [];
  const invoke = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (cmd === "run") calls.push(args.request);
    return invoke(cmd, args);
  };
  await page.goto("/");
  await button(page, "다크 테마로 전환").click();
  const tree = page.locator(".source-tree");
  const work = page.locator(".workspace:not([hidden])");
  await button(tree, p.name).click();
  if (engine.startsWith("redis")) {
    const scan = tree.getByPlaceholder(/SCAN/);
    await scan.fill("inventory:SKU-104");
    await scan.press("Enter");
    await tree
      .locator(".leaf")
      .filter({ hasText: "inventory:SKU-104" })
      .click();
  } else {
    await button(
      tree,
      engine === "postgresql" ? "public.orders" : "orders",
    ).click();
  }
  await expect(work.getByRole("gridcell").first()).toBeVisible();
  await button(work, "콘솔 열기").click();
  const editor = work.getByLabel("쿼리 편집기");
  const list = work.getByRole("listbox", { name: "쿼리 제안" });
  await expect(editor).toBeFocused();
  async function write(text) {
    await editor.press("ControlOrMeta+a");
    await page.keyboard.insertText(text);
  }
  async function snap(name) {
    if (!process.env.QUARRY_SNAPSHOTS) return;
    await page.evaluate(() => document.fonts.ready);
    await page.mouse.move(1, 1);
    await page.screenshot({
      path: "/tmp/quarry-assist-" + name + ".png",
      animations: "disabled",
    });
  }
  return { work, editor, list, write, snap, calls };
}

for (const engine of ["mysql", "mariadb", "sqlserver", "postgresql"]) {
  test(
    engine + " · 테이블과 JOIN 별칭 자동 완성, 자료형 표시, 29행 실행",
    async ({ page, bridge }) => {
      const { work, editor, list, write, snap, calls } = await consoleFor(
        page,
        bridge,
        engine,
      );
      const source =
        engine === "sqlserver"
          ? "dbo."
          : engine === "postgresql"
            ? "public."
            : "";
      await write("SELECT * FROM " + source + "ord");
      await expect(
        list.getByRole("option", { name: /orders.*테이블/ }),
      ).toBeVisible();
      await editor.press("Tab");
      await expect(editor).toHaveText("SELECT * FROM " + source + "orders");
      await write(
        "-- 결제 완료 주문\nSELECT o.order_no, c.name, o.channel, o.total_krw\nFROM " +
          source +
          "orders o\nJOIN " +
          source +
          "customers c ON c.id = o.customer_id\nWHERE o.status = 'paid' AND o",
      );
      await editor.press(".");
      await expect(
        list.getByRole("option", { name: /total_krw.*int/i }),
      ).toBeVisible();
      await expect(list).toContainText("PK");
      await expect(list).not.toContainText("email");
      await expect(list).toBeInViewport({ ratio: 1 });
      await expect(work.locator(".cm-tooltip-autocomplete")).toHaveCSS(
        "background-color",
        "rgb(32, 33, 34)",
      );
      await snap(engine);
      await editor.pressSequentially("tot");
      await expect(list.locator('[aria-selected="true"]')).toContainText(
        "total_krw",
      );
      await editor.press("Enter");
      await expect(editor).toContainText("AND o.total_krw");
      await page.keyboard.insertText(" > 100000\nORDER BY o.total_krw DESC;");
      await expect(editor.locator(".query-keyword").first()).toHaveText(
        "SELECT",
      );
      await expect(editor.locator(".query-table").first()).toHaveText("orders");
      await expect(editor.locator(".query-alias").first()).toHaveText("o");
      await expect(editor.locator(".query-string").first()).toHaveText(
        "'paid'",
      );
      await expect(editor.locator(".query-comment")).toHaveText(
        "-- 결제 완료 주문",
      );
      await expect(editor.locator(".query-number").first()).toHaveText(
        "100000",
      );
      expect(calls.filter((r) => r.action === "execute")).toHaveLength(0);
      await editor.press("ControlOrMeta+Enter");
      await expect(work.locator(".result-count")).toHaveText("29행");
      await snap(engine + "-result");
      await editor.press("ControlOrMeta+j");
      await expect(list).toContainText("SELECT … FROM");
      await editor.press("Escape");
      await expect(list).toBeHidden();
      expect(calls.filter((r) => r.action === "execute")).toHaveLength(1);
      expect(
        calls.filter((r) => r.action === "describe" && r.object === "orders"),
      ).toHaveLength(1);
    },
  );
}

test("열 정보를 기다리는 중 별칭에 점을 붙여도 최신 제안 표시", async ({
  page,
  bridge,
}) => {
  const { editor, list, write, calls } = await consoleFor(
    page,
    bridge,
    "mysql",
  );
  const invoke = bridge.invoke;
  let release;
  const delay = new Promise((resolve) => {
    release = resolve;
  });
  bridge.invoke = async (cmd, args) => {
    const result = await invoke(cmd, args);
    if (cmd === "run" && args.request.action === "describe") await delay;
    return result;
  };
  const descriptions = () => calls.filter((r) => r.action === "describe");
  try {
    await write("SELECT * FROM orders o WHERE o");
    await expect.poll(() => descriptions().length).toBe(1);
    await editor.press(".");
    await expect(editor).toHaveText("SELECT * FROM orders o WHERE o.");
  } finally {
    release();
  }
  await expect(list).toContainText("total_krw");
  expect(descriptions()).toHaveLength(1);
});

test("수동 호출 설정, 스니펫의 입력 위치 이동, 작은 창과 라이트 테마", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const { editor, list, work, snap, write } = await consoleFor(
    page,
    bridge,
    "mysql",
  );
  await button(page, "환경 설정").click();
  await button(page, "수동 호출만").click();
  await button(page, "Light Modern 2026").click();
  await button(page, "완료").click();
  await write("sel");
  await expect(editor).toHaveText("sel");
  await button(work, "쿼리 어시스트").click();
  await expect(list).toContainText("SELECT … FROM");
  await expect(list).toBeInViewport({ ratio: 1 });
  await expect(work.locator(".cm-tooltip-autocomplete")).toHaveCSS(
    "background-color",
    "rgb(250, 250, 253)",
  );
  await snap("light");
  await list.getByRole("option", { name: /SELECT … FROM/ }).click();
  await expect(editor).toContainText("table_name");
  await page.keyboard.insertText("ord");
  await editor.press("ControlOrMeta+j");
  await expect(list).toContainText("orders");
  await editor.press("Tab");
  await expect(editor).toContainText("FROM orders");
  await editor.press("Tab");
  await page.keyboard.insertText("25");
  await expect(editor).toContainText("LIMIT 25");
  await editor.press("ControlOrMeta+Enter");
  await expect(work.locator(".result-count")).toHaveText("25행");
  await write("SELECT * FROM orders -- comment");
  await editor.press("ControlOrMeta+j");
  await expect(work.getByRole("status")).toContainText("제안이 없습니다");
  await write("SELECT * FROM ord");
  await expect(list).toBeHidden();
  await editor.press("Control+Space");
  await expect(list).toContainText("orders");
  expect(
    await work
      .locator(".console-actions")
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.reload();
  await button(page, "환경 설정").click();
  await expect(button(page, "수동 호출만")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("MongoDB · find 템플릿, 컬렉션과 실제 문서 필드, 조건 연산자", async ({
  page,
  bridge,
}) => {
  const { editor, list, work, snap, write, calls } = await consoleFor(
    page,
    bridge,
    "mongodb",
  );
  const n = calls.length;
  await write("fi");
  await expect(list.locator('[aria-selected="true"]')).toContainText("find");
  await editor.press("Tab");
  await editor.pressSequentially("ord");
  await expect(list).toContainText("orders");
  await editor.press("Tab");
  await expect(editor).toContainText('"find": "orders"');
  await editor.press("Tab");
  await editor.pressSequentially("st");
  await expect(list).toContainText("status");
  await editor.press("Tab");
  await expect(editor).toContainText('"status": ');
  await page.keyboard.insertText('"paid"');
  await editor.press("ControlOrMeta+Enter");
  await expect(work.getByRole("gridcell").first()).toBeVisible();
  await write('{"find":"orders", "filter":{"total":{');
  await editor.pressSequentially("$g");
  await expect(list).toContainText("$gt");
  await snap("mongo");
  await list.getByRole("option", { name: /^\$gt\s*조건/ }).click();
  await page.keyboard.insertText("10000}}}");
  await expect(editor.locator(".query-keyword").first()).toHaveText('"find"');
  await expect(editor.locator(".query-name").first()).toHaveCSS(
    "color",
    "rgb(126, 231, 135)",
  );
  await expect(editor.locator(".query-operator").first()).toHaveText('"$gt"');
  await editor.press("ControlOrMeta+Enter");
  await expect(work.getByRole("gridcell").first()).toBeVisible();
  expect(calls.slice(n).map((r) => r.action)).toEqual(["execute", "execute"]);
});

for (const engine of ["redis", "redisCluster"]) {
  test(
    engine + " · 키 이름과 옵션 제안 및 HSCAN 실행",
    async ({ page, bridge }) => {
      const { editor, list, work, snap, write, calls } = await consoleFor(
        page,
        bridge,
        engine,
      );
      const n = calls.length;
      await write("hsc");
      await expect(list).toContainText("HSCAN");
      await editor.press("Tab");
      await editor.pressSequentially(" inve");
      await expect(list).toContainText("inventory:SKU-104");
      await snap(engine);
      await editor.press("Tab");
      await expect(editor).toHaveText('HSCAN "inventory:SKU-104"');
      await editor.pressSequentially(" 0 CO");
      await expect(list).toContainText("COUNT");
      await editor.press("Tab");
      await page.keyboard.insertText(" 100");
      await expect(editor.locator(".query-keyword")).toHaveText("HSCAN");
      await expect(editor.locator(".query-key")).toHaveText(
        '"inventory:SKU-104"',
      );
      await expect(editor.locator(".query-option")).toHaveText("COUNT");
      await editor.press("ControlOrMeta+Enter");
      await expect(
        work.getByRole("gridcell", { name: "warehouse" }),
      ).toBeVisible();
      expect(calls.slice(n).map((r) => r.action)).toEqual(["execute"]);
    },
  );
}
