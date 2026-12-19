import { buttonTab, test, expect } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const cell = (root, name) =>
  root.getByRole("gridcell", { name, exact: true }).first();

async function ready(page, bridge) {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.copied = text;
        },
      },
    }),
  );
  const seen = [];
  const invoke = bridge.invoke;
  await bridge.invoke("add_demos");
  bridge.invoke = async (command, args) => {
    if (command === "run") seen.push(args);
    return invoke(command, args);
  };
  await page.goto("/");
  const w = page.locator(".workspace:not([hidden])");
  const grid = w.getByRole("grid");
  const dialog = page.getByRole("dialog", { name: "행 비교" });
  async function open(name, table = "orders") {
    const source = page.locator(".source").filter({ has: button(page, name) });
    await button(source, name).click();
    await source.getByTitle(table, { exact: true }).click();
    await expect(grid.getByRole("gridcell").first()).toBeVisible();
  }
  async function choose(action) {
    await page.keyboard.press("Shift+F10");
    await w.getByRole("menuitem", { name: action, exact: true }).click();
  }
  return { seen, w, grid, dialog, open, choose };
}

test("행 비교 · 다른 DB의 같은 행, 새로고침과 기준 탭 닫기", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const { seen, w, grid, dialog, open, choose } = await ready(page, bridge);
  await open("Local MySQL");
  await cell(grid, "Q-10012").dblclick();
  const n = seen.length;
  await button(w.locator(".inspector"), "비교 기준으로 지정").click();
  const pinned = button(page, "비교 기준 해제");
  await expect(pinned).toContainText("Local MySQL");
  expect(seen).toHaveLength(n);
  await open("Local PostgreSQL", "public.orders");
  await cell(grid, "Q-10012").click();
  const m = seen.length;
  await choose("기준 행과 비교");
  await expect(dialog).toContainText("모든 필드가 같습니다");
  await expect(dialog.locator("thead")).toContainText("Local MySQL");
  await expect(dialog.locator("thead")).toContainText("Local PostgreSQL");
  await expect(dialog.locator("tbody tr")).toHaveCount(9);
  await page.keyboard.press("Escape");
  await expect(grid).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(grid.locator(".current-cell")).toHaveText("Q-10013");
  await choose("기준 행과 비교");
  const row = dialog.getByRole("row").filter({ hasText: "order_no" });
  await expect(row.locator("td")).toHaveText(["Q-10012", "Q-10013"]);
  expect(seen).toHaveLength(m);
  await button(dialog, "현재 행을 기준으로").click();
  await expect(pinned).toContainText("Local PostgreSQL");
  await expect(grid).toBeFocused();
  await page.keyboard.press("ControlOrMeta+r");
  await expect.poll(() => seen.length).toBeGreaterThan(m);
  await expect(grid.locator(".current-cell")).toHaveText("Q-10013");
  await expect(pinned).toContainText("Local PostgreSQL");
  await page.keyboard.press("ControlOrMeta+w");
  await expect(pinned).toHaveCount(0);
  await expect(grid.locator(".current-cell")).toHaveText("Q-10012");
});

test("행 비교 · 재실행 전의 값을 고정하고 숫자와 공백을 그대로 복사한다", async ({
  page,
  bridge,
}) => {
  const { w, grid, dialog, open, choose } = await ready(page, bridge);
  await open("Local MySQL");
  await button(w, "콘솔 열기").click();
  const editor = w.getByLabel("쿼리 편집기");
  async function query(fields, amount) {
    await editor.press("ControlOrMeta+a");
    await page.keyboard.insertText(
      "SELECT order_no, " +
        fields +
        ", " +
        amount +
        " AS balance FROM orders WHERE id = 12",
    );
    await editor.press("ControlOrMeta+Enter");
    await expect(cell(grid, amount)).toBeVisible();
    await cell(grid, "Q-10012").click();
  }
  await query(
    "NULL AS note,'a ' AS flag,'12' AS marker",
    "9007199254740992.4300",
  );
  await choose("비교 기준으로 지정");
  await query(
    "'NULL' AS note,'a' AS flag,12 AS marker",
    "9007199254740992.4301",
  );
  await choose("기준 행과 비교");
  await expect(dialog.locator("thead")).toContainText("Q-10012");
  await expect(dialog.locator("tbody td")).toHaveText([
    "NULL",
    '"NULL"',
    '"a "',
    "a",
    '"12"',
    "12",
    "9007199254740992.4300",
    "9007199254740992.4301",
  ]);
  await expect(dialog.locator("tbody mark")).toHaveText(["0", "1"]);
  for (const [label, expected] of [
    ["기준 flag", "a "],
    ["기준 balance", "9007199254740992.4300"],
    ["현재 note", "NULL"],
  ]) {
    await button(dialog, label + " 복사").click();
    await expect.poll(() => page.evaluate(() => window.copied)).toBe(expected);
  }
  await page.keyboard.press("Escape");
  await button(page, "비교 기준 해제").click();
  await expect(grid).toBeFocused();
});

test("행 비교 · MongoDB에서 선택한 경로만 JSON으로 복사하고 검색으로 가린 값은 제외한다", async ({
  page,
  bridge,
}) => {
  const { seen, w, grid, dialog, open, choose } = await ready(page, bridge);
  await open("Local MongoDB");
  await button(w, "콘솔 열기").click();
  const editor = w.getByLabel("쿼리 편집기");
  async function project(original) {
    const stage = original ? "old" : "new";
    const command = {
      aggregate: "orders",
      pipeline: [
        { $match: { orderNo: "Q-10012" } },
        {
          $project: {
            _id: 0,
            orderNo: 1,
            items: { $literal: [{ quantity: original ? 2 : 5 }] },
            contact: { $literal: stage + "@example.com" },
            payment: { $literal: { tax: original ? 1080 : 2090 } },
            stage: { $literal: stage },
          },
        },
      ],
    };
    await editor.press("ControlOrMeta+a");
    await page.keyboard.insertText(JSON.stringify(command));
    await editor.press("ControlOrMeta+Enter");
    await expect(cell(grid, stage)).toBeVisible();
    await cell(grid, "Q-10012").click();
  }
  await project(true);
  await choose("비교 기준으로 지정");
  await project(false);
  await choose("기준 행과 비교");
  const n = seen.length;
  const clipboard = () => page.evaluate(() => JSON.parse(window.copied));
  const values = [
    { field: "items[0].quantity", baseline: 2, current: 5 },
    { field: "payment.tax", baseline: 1080, current: 2090 },
  ];
  for (const { field } of values)
    await dialog.getByRole("checkbox", { name: field + " 선택" }).check();
  await button(dialog, "선택 2개 JSON 복사").click();
  await expect.poll(clipboard).toEqual(values);
  await page.keyboard.press("ControlOrMeta+f");
  await page.keyboard.type("tax");
  await expect(button(dialog, "선택 1개 JSON 복사")).toBeEnabled();
  await page.keyboard.press("ControlOrMeta+Shift+c");
  await expect.poll(clipboard).toEqual(values.slice(1));
  await page.keyboard.press("Escape");
  await expect(dialog.locator("tbody input:checked")).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+Shift+c");
  await expect.poll(clipboard).toEqual(values.slice(1));
  await page.keyboard.type("none");
  await expect(
    dialog.getByRole("button", { name: /JSON 복사/ }),
  ).toBeDisabled();
  expect(seen).toHaveLength(n);
});

test("행 비교 · 키보드만으로 기준 지정, 일치 필드 선택과 복사, 표 복귀", async ({
  page,
  bridge,
}) => {
  const { seen, grid, dialog, open } = await ready(page, bridge);
  const key = (key) => page.keyboard.press(key);
  await open("Local MariaDB");
  await cell(grid, "Q-10012").click();
  await key("Shift+ArrowDown");
  await key("Shift+Enter");
  await expect(button(page, "비교 기준 해제")).toHaveCount(0);
  await key("Escape");
  await cell(grid, "Q-10012").click();
  await key("Shift+Enter");
  await open("Local SQL Server");
  await cell(grid, "Q-10013").click();
  const n = seen.length;
  await key("Shift+Enter");
  const search = dialog.getByRole("textbox");
  await expect(search).toBeFocused();
  await page.keyboard.type("total");
  await key("Enter");
  await expect(button(dialog, "선택 1개 JSON 복사")).toBeEnabled();
  await key("ControlOrMeta+Shift+c");
  await expect
    .poll(() => page.evaluate(() => JSON.parse(window.copied)))
    .toEqual([{ field: "total_krw", baseline: 226500, current: 12000 }]);
  await key("Enter");
  await expect(dialog.locator("tbody input:checked")).toHaveCount(0);
  await key("Escape");
  await expect(search).toHaveValue("");
  await key("Escape");
  await expect(grid).toBeFocused();
  await key("ArrowUp");
  await expect(grid.locator(".current-cell")).toHaveText("Q-10012");
  expect(seen).toHaveLength(n);
});

test("행 비교 · 새 검색에서는 이전 범위 변경으로 해제한 필드를 세지 않는다", async ({
  page,
  bridge,
}) => {
  const { w, grid, dialog, open } = await ready(page, bridge);
  const key = (k) => page.keyboard.press(k);
  await open("Local MySQL");
  const filter = w.getByLabel("필터 조건");
  await filter.fill("id IN (98,248)");
  await filter.press("Enter");
  await cell(grid, "Q-10098").click();
  await key("Shift+Enter");
  await cell(grid, "Q-10248").click();
  await key("Shift+Enter");
  const all = dialog.getByRole("button", { name: /^전체 \d/ });
  await all.click();
  for (const name of ["order_no", "customer", "status"])
    await dialog
      .getByRole("checkbox", { name: name + " 선택", exact: true })
      .check();
  await dialog.getByRole("button", { name: /^값 다름 \d/ }).click();
  await expect(dialog).toContainText("숨겨진 필드 1개 선택 해제");
  await key("ControlOrMeta+Shift+c");
  const clipboard = () =>
    page.evaluate(() => JSON.parse(window.copied).map((c) => c.field));
  await expect.poll(clipboard).toEqual(["order_no", "status"]);
  await all.click();
  await expect(button(dialog, "선택 2개 JSON 복사")).toBeEnabled();
  await key("ControlOrMeta+f");
  await page.keyboard.type("status");
  await expect(dialog).toContainText("숨겨진 필드 1개 선택 해제");
  await key("Escape");
  await key("ControlOrMeta+Shift+c");
  await expect.poll(clipboard).toEqual(["status"]);
});

test("행 비교 · 긴 본문의 변경 부분, 원문과 선택한 필드의 JSON, 포커스 복원", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const { w, grid, dialog, open, seen } = await ready(page, bridge);
  await open("Local PostgreSQL", "public.orders");
  await button(w, "콘솔 열기").click();
  const editor = w.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    "SELECT order_no, repeat('접수 ',12000) || CASE WHEN id=12 THEN 'A186' ELSE 'B287' END || repeat(' 정상',2000) AS payload FROM public.orders WHERE id IN (12,13) ORDER BY id",
  );
  await editor.press("ControlOrMeta+Enter");
  await cell(grid, "Q-10012").click();
  const n = seen.length;
  const key = (text) => page.keyboard.press(text);
  await key("Shift+Enter");
  await key("ArrowDown");
  await key("Shift+Enter");
  const row = dialog.getByRole("row").filter({ hasText: "payload" });
  await expect(row.locator("td mark")).toHaveText(["A186", "B287"]);
  expect((await row.textContent()).length).toBeLessThan(400);
  await page.keyboard.type("B287");
  await expect(row.locator("td mark")).toHaveText(["B287"]);
  await expect(row.locator("td").first()).toContainText("A186");
  await key("Enter");
  await key("ControlOrMeta+Shift+c");
  const text = (code) => "접수 ".repeat(12000) + code + " 정상".repeat(2000);
  await expect
    .poll(() => page.evaluate(() => JSON.parse(window.copied)))
    .toEqual([
      { field: "payload", baseline: text("A186"), current: text("B287") },
    ]);
  const expand = button(dialog, "현재 payload 전체 보기");
  await expand.click();
  const full = page.getByRole("dialog", { name: "필드 전체 보기" });
  await expect(full.locator("mark")).toHaveText("B287");
  await expect(full.locator("mark")).toBeInViewport();
  await expect(full.locator("pre")).toHaveCSS("white-space", "pre");
  await button(full, "원문 복사").click();
  await expect
    .poll(() => page.evaluate(() => window.copied))
    .toBe(text("B287"));
  // The copied receipt is longer than Chromium can compile as one RegExp.
  // Both rows start with the same 36,000 characters.
  const receipt = await page.evaluate(() => window.copied);
  const pasteReceipt = async (input) => {
    await expect(input).toBeFocused();
    await expect(input).toHaveJSProperty("spellcheck", false);
    await page.keyboard.insertText(receipt);
    await expect
      .poll(() =>
        input.evaluate(
          (el) =>
            el.selectionStart === el.value.length &&
            el.scrollWidth - el.clientWidth - el.scrollLeft <= 1,
        ),
      )
      .toBe(true);
  };
  await key("ControlOrMeta+f");
  await pasteReceipt(full.getByRole("textbox"));
  await expect(full).toContainText("1 / 1");
  await expect(full.locator("mark")).toHaveText(receipt);
  await key("Escape");
  await key("Escape");
  await expect(expand).toBeFocused();
  await expect(dialog.getByRole("textbox")).toHaveValue("B287");
  await key("ControlOrMeta+f");
  await pasteReceipt(dialog.getByRole("textbox"));
  await expect(row.locator("td").first().locator("mark")).toHaveCount(0);
  await expect(row.locator("td").last().locator("mark")).toHaveCount(1);
  await key("Escape");
  await expect(button(dialog, "선택 1개 JSON 복사")).toBeEnabled();
  await key("Escape");
  await expect(grid).toBeFocused();
  await key("Enter");
  await key("Enter");
  const inspector = w.locator(".inspector");
  await pasteReceipt(inspector.getByRole("textbox"));
  await expect(inspector.locator("article mark")).toHaveCount(1);
  // The full view inherits the query. Replacing it with the same clipboard
  // text moves the caret without changing the React state.
  await button(inspector, "payload 전체 보기").click();
  await key("ControlOrMeta+f");
  const inherited = full.getByRole("textbox");
  await expect(inherited).toHaveValue(receipt);
  await key("ControlOrMeta+a");
  await pasteReceipt(inherited);
  await key("Escape");
  await key("Escape");
  await inspector.getByRole("textbox").focus();
  await key("Enter");
  await expect(grid).toBeFocused();
  await expect(grid.locator(".current-cell")).toHaveAttribute(
    "data-grid-col",
    "1",
  );
  await page.evaluate(() => {
    window.copied = "";
  });
  await key("ControlOrMeta+c");
  await expect.poll(() => page.evaluate(() => window.copied)).toBe(receipt);
  expect(seen).toHaveLength(n);
});

test("행 비교 · 역방향 키보드 탐색 중 복사할 값과 도구가 고정 제목 아래에 보인다", async ({
  page,
  bridge,
  browserName,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const { grid, dialog, w, open, seen } = await ready(page, bridge);
  await open("Local PostgreSQL", "public.orders");
  await button(w, "콘솔 열기").click();
  const editor = w.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(`SELECT order_no,status,total_krw,
    repeat('배송지 / ',200)||order_no||repeat(' 배송중',70) AS delivery_history,
    note, ordered_at,customer_id,customer,
    json_build_object('주문번호',order_no,'상태',status,'메모',note,
      '세부',json_build_object('채널',channel,'요금',total_krw)) AS receipt,channel,id
    FROM public.orders WHERE id IN (98,248) ORDER BY id`);
  await editor.press("ControlOrMeta+Enter");
  const key = (s) => page.keyboard.press(s);
  await cell(grid, "Q-10098").click();
  await key("Shift+Enter");
  await cell(grid, "Q-10248").click();
  const n = seen.length;
  await key("Shift+Enter");
  await button(dialog, "전체 11").click();
  await dialog.getByLabel("ordered_at 선택").focus();
  for (let i = 0; i < 4; i++) await key("Shift+" + buttonTab(browserName));
  const current = button(dialog, "현재 delivery_history 복사");
  await expect(current).toBeFocused();
  const header = await dialog.locator("thead th").first().boundingBox();
  const area = await dialog.locator(".compare-scroll").boundingBox();
  const box = await current.boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(header.y + header.height);
  expect(box.y + box.height).toBeLessThanOrEqual(area.y + area.height);
  await key("Enter");
  await expect
    .poll(() => page.evaluate(() => window.copied))
    .toBe("배송지 / ".repeat(200) + "Q-10248" + " 배송중".repeat(70));
  await key("Escape");
  await key("Enter");
  const panel = w.locator(".inspector");
  const search = panel.getByRole("textbox");
  await search.fill("요금");
  await expect(button(panel, "receipt 전체 보기")).toBeInViewport({ ratio: 1 });
  await expect(panel.locator("mark")).toBeInViewport({ ratio: 1 });
  await search.fill("order_no");
  await button(panel, "order_no 복사").click();
  await key("Escape");
  await expect(grid).toBeFocused();
  await key("ArrowUp");
  await expect(grid.locator(".current-cell")).toHaveText("Q-10098");
  expect(seen).toHaveLength(n);
});

test("행 비교 · 긴 행이 화면 하단에 걸려도 클릭한 복사 버튼과 체크박스가 움직이지 않는다", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const { w, grid, dialog, open } = await ready(page, bridge);
  await open("Local PostgreSQL", "public.orders");
  await button(w, "콘솔 열기").click();
  const editor = w.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+a");
  await page.keyboard
    .insertText(`SELECT order_no,id,customer,channel,status,customer_id,
      repeat('상세 배송 요청 ',105) || order_no || repeat(' 결정',400) AS delivery_history, ordered_at,note
    FROM public.orders WHERE id IN (12,13) ORDER BY id`);
  await editor.press("ControlOrMeta+Enter");
  await cell(grid, "Q-10012").click();
  for (const key of ["Shift+Enter", "ArrowDown", "Shift+Enter"])
    await page.keyboard.press(key);
  await button(dialog, "전체 9").click();
  const copy = button(dialog, "현재 delivery_history 복사");
  const check = dialog.getByRole("checkbox", { name: "delivery_history 선택" });
  const area = dialog.locator(".compare-scroll");
  const edge = await area.boundingBox();
  const row = await dialog
    .locator("tbody tr")
    .filter({ hasText: "delivery_history" })
    .boundingBox();
  expect(row.y + row.height).toBeGreaterThan(edge.y + edge.height);
  for (const target of [copy, check]) {
    const box = await target.boundingBox();
    expect(box.y + box.height).toBeLessThan(edge.y + edge.height);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    expect(await area.evaluate((e) => e.scrollTop)).toBe(0);
  }
  await expect(check).toBeChecked();
  await expect
    .poll(() => page.evaluate(() => window.copied))
    .toBe("상세 배송 요청 ".repeat(105) + "Q-10013" + " 결정".repeat(400));
});

test("행 비교 · JOIN을 없애도 배송 ID와 실제 id_2, 금액의 표시 자릿수가 섞이지 않는다", async ({
  page,
  bridge,
}) => {
  const { w, grid, dialog, open, seen } = await ready(page, bridge);
  await open("Local PostgreSQL", "public.orders");
  await button(w, "콘솔 열기").click();
  const editor = w.getByLabel("쿼리 편집기");
  const command = async (sql, amount) => {
    await editor.press("ControlOrMeta+a");
    await page.keyboard.insertText(sql);
    await editor.press("ControlOrMeta+Enter");
    await expect(cell(grid, amount)).toBeVisible();
    await cell(grid, "Q-10231").click();
    await page.keyboard.press("Shift+Enter");
  };
  await command(
    `SELECT o.order_no, o.id, s.id, o.customer_id AS id_2,
      (o.total_krw/100.0)::numeric(30,2) AS amount, 7 AS fee, 8 AS "fee "
      FROM public.orders o JOIN public.shipments s ON s.order_id=o.id
      WHERE o.order_no='Q-10231'`,
    "478.00",
  );
  await command(
    `SELECT o.order_no, o.id, o.customer_id AS id_2,
      (o.total_krw/100.0)::numeric(30,4) AS amount, 9 AS fee, 10 AS "fee "
      FROM public.orders o WHERE o.order_no='Q-10231'`,
    "478.0000",
  );
  const n = seen.length;
  await expect(dialog.locator("thead")).toContainText("실행 1");
  await expect(dialog.locator("thead")).toContainText("실행 2");
  await expect(dialog.locator("tbody th")).toHaveText(["fee", '"fee "']);
  await button(dialog, "표기만 다름 1").click();
  await expect(dialog.locator("tbody td")).toHaveText(["478.00", "478.0000"]);
  await button(dialog, "전체 7").click();
  await dialog.getByLabel("표시된 필드 모두 선택").check();
  await button(dialog, "선택 7개 JSON 복사").click();
  await expect
    .poll(() => page.evaluate(() => JSON.parse(window.copied)))
    .toEqual([
      { field: "order_no", baseline: "Q-10231", current: "Q-10231" },
      { field: "id", baseline: 231, current: 231 },
      { field: "id_3", baseline: 105 },
      { field: "id_2", baseline: 21, current: 21 },
      { field: "amount", baseline: "478.00", current: "478.0000" },
      { field: "fee", baseline: 7, current: 9 },
      { field: "fee ", baseline: 8, current: 10 },
    ]);
  expect(seen).toHaveLength(n);
});

test("행 비교 · 고객 도시를 선택한 후 검색을 지워도 고객 전체가 다시 선택되지 않는다", async ({
  page,
  bridge,
}) => {
  const { grid, dialog, open, seen } = await ready(page, bridge);
  const key = (text) => page.keyboard.press(text);
  await open("Local MongoDB");
  await cell(grid, "Q-10009").click();
  await key("Shift+Enter");
  await cell(grid, "Q-10011").click();
  const n = seen.length;
  await key("Shift+Enter");
  await dialog.getByRole("button", { name: /^전체 \d/ }).click();
  const parent = dialog.getByRole("checkbox", {
    name: "customer 선택",
    exact: true,
  });
  await parent.check();
  await key("ControlOrMeta+f");
  await page.keyboard.type("city");
  await expect(dialog).toContainText("숨겨진 필드 1개 선택 해제");
  await key("Enter");
  await key("ControlOrMeta+Shift+c");
  const city = [{ field: "customer.city", baseline: "부산", current: "서울" }];
  const clipboard = () => page.evaluate(() => JSON.parse(window.copied));
  await expect.poll(clipboard).toEqual(city);
  await button(dialog, "검색 지우기").click();
  await expect(parent).not.toBeChecked();
  await expect(button(dialog, "선택 JSON 복사")).toBeDisabled();
  await key("ControlOrMeta+Shift+c");
  expect(await clipboard()).toEqual(city);
  expect(seen).toHaveLength(n);
});

test("행 비교 · 서로 다른 주문 필드명은 자동으로 합치지 않고 양쪽 값을 찾는다", async ({
  page,
  bridge,
}) => {
  const { seen, grid, dialog, open, choose } = await ready(page, bridge);
  await open("Local MySQL");
  await cell(grid, "Q-10012").click();
  await choose("비교 기준으로 지정");
  await open("Local MongoDB");
  await cell(grid, "Q-10012").click();
  const n = seen.length;
  await choose("기준 행과 비교");
  const rows = dialog.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "status" }).locator("td")).toHaveText([
    "paid",
    "pending",
  ]);
  await page.keyboard.press("ControlOrMeta+f");
  await page.keyboard.type("total");
  await expect(rows.locator("td")).toHaveText([
    "226500",
    "필드 없음",
    "필드 없음",
    "96000",
  ]);
  await page.keyboard.press("ControlOrMeta+f");
  await page.keyboard.type("Q-10012");
  await expect(rows.locator("th")).toHaveText(["order_no", "orderNo"]);
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(2);
  await button(dialog, "한쪽에만 13").click();
  await expect(rows).toHaveCount(13);
  await page.keyboard.press("Escape");
  await expect(grid).toBeFocused();
  expect(seen).toHaveLength(n);
});
