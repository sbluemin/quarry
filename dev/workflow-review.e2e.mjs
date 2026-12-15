import { test, expect } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const workspace = (page) => page.locator(".workspace:not([hidden])");
const cell = (root, name) =>
  root.getByRole("gridcell", { name, exact: true }).first();
const source = (page, name) =>
  page.locator(".source").filter({ has: button(page, name) });
async function open(page, bridge, name = "Local MySQL", table = "orders") {
  await bridge.invoke("add_demos");
  await page.goto("/");
  const tree = source(page, name);
  await button(tree, name).click();
  await tree
    .getByTitle(name === "Local PostgreSQL" ? "public." + table : table, {
      exact: true,
    })
    .click();
  const work = workspace(page);
  await expect(work.getByRole("gridcell").first()).toBeVisible();
  return work;
}
async function filter(work, text) {
  const input = work.getByLabel("필터 조건");
  await input.fill(text);
  await input.press("Enter");
}
async function run(page, work, sql) {
  await button(work, "콘솔 열기").click();
  const editor = work.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(sql);
  await editor.press("ControlOrMeta+Enter");
  await expect(work.getByRole("gridcell").first()).toBeVisible();
}

test.use({ viewport: { width: 1024, height: 680 } });

test("설치 후 첫 실행에서 데모 준비 단계를 확인하고 주문을 연다", async ({
  page,
  readClipboard,
}) => {
  await page.goto("/");
  const home = page.getByLabel("시작", { exact: true });
  await expect(home).toContainText("소스 코드와 Docker");
  await expect(home).toContainText("연결 7개");
  await expect(home).toContainText("orders");
  await button(home, "준비 방법").click();
  const guide = page.getByRole("dialog", { name: "개발용 데모 준비" });
  await button(guide, "명령 복사").click();
  await expect
    .poll(readClipboard)
    .toBe(await guide.locator("pre").textContent());
  await expect(guide).toContainText("npm run demo");
  await page.keyboard.press("Escape");
  await expect(button(home, "준비 방법")).toBeFocused();
  await button(home, "로컬 Docker 데모 열기").click();
  await expect(page.locator(".source-row")).toHaveCount(7);
  await expect(cell(workspace(page), "Q-10001")).toBeVisible();
  await button(page, "환경 설정").click();
  await button(page, "준비 방법").click();
  await expect(guide).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "환경 설정" })).toBeVisible();
});

test("고객 이름만 역순 선택해 CSV와 JSON으로 저장하고 전체 열은 따로 저장한다", async ({
  page,
  bridge,
}) => {
  const work = await open(page, bridge, "Local MySQL", "customers");
  const modal = page.getByRole("dialog");
  const scope = modal.getByLabel("저장 범위");
  const dialog = () => button(work, "내보내기").click();
  await cell(work, "박준호").click();
  await dialog();
  await expect(scope).toHaveValue("page");
  await expect(scope.locator('[value="cells"]')).toHaveCount(0);
  await modal.press("Escape");
  await work.getByRole("grid").press("Shift+ArrowUp");
  for (const format of ["CSV", "JSON"]) {
    await dialog();
    await expect(scope).toHaveValue("cells");
    await expect(scope.locator("option:checked")).toHaveText(
      "선택 영역 · 2행 × 1열 (name)",
    );
    await button(modal, format + " 저장").click();
    await expect(modal).toHaveCount(0);
  }
  expect(bridge.exports[0].data).toBe('\ufeff"name"\r\n"김민서"\r\n"박준호"');
  expect(JSON.parse(bridge.exports[1].data)).toEqual([
    { name: "김민서" },
    { name: "박준호" },
  ]);
  await dialog();
  await scope.selectOption("selection");
  await button(modal, "JSON 저장").click();
  await expect(modal).toHaveCount(0);
  const records = JSON.parse(bridge.exports[2].data);
  expect(records).toHaveLength(2);
  expect(Object.keys(records[0])).toEqual([
    "id",
    "name",
    "email",
    "city",
    "tier",
  ]);
});

test("JOIN의 두 id를 구별하고 차트는 보이는 막대 수에 관계없이 전체 집계를 저장한다", async ({
  page,
  bridge,
}) => {
  const work = await open(page, bridge);
  await run(
    page,
    work,
    "SELECT o.id, c.id, o.total_krw FROM orders o JOIN customers c ON c.id = o.customer_id ORDER BY o.id LIMIT 60;",
  );
  await expect(work.getByRole("columnheader")).toHaveText([
    "id",
    "id_2",
    "total_krw",
  ]);
  await button(work, "차트").click();
  const group = work.getByLabel("그룹", { exact: true });
  const metric = work.getByLabel("집계", { exact: true });
  await expect(group.locator("option")).toHaveText(["id", "id_2", "total_krw"]);
  await expect(metric.locator("option")).toHaveText([
    "행 수",
    "id 합계",
    "id_2 합계",
    "total_krw 합계",
  ]);
  await metric.selectOption({ label: "total_krw 합계" });
  const modal = page.getByRole("dialog"),
    scope = modal.getByLabel("저장 범위");
  for (const [key, count, maximum] of [
    ["id", 60, 226500],
    ["id_2", 30, 346500],
  ]) {
    await group.selectOption({ label: key });
    await expect(work.locator(".bar-chart header strong").first()).toHaveText(
      key,
    );
    await expect(work.locator(".bar-line b").first()).toHaveText(
      maximum.toLocaleString("en-US"),
    );
    await button(work, "결과 내보내기").click();
    await expect(scope.locator("option:checked")).toHaveText(
      "차트 집계 · " + count + "그룹",
    );
    await expect(scope.locator('[value="page"]')).toHaveText(
      "원본 데이터 · 60행",
    );
    await button(modal, "JSON 저장").click();
    await expect(modal).toHaveCount(0);
    const groups = JSON.parse(bridge.exports.at(-1).data);
    expect(groups).toHaveLength(count);
    expect(new Set(groups.map((g) => g[key])).size).toBe(count);
    expect(groups[0]["total_krw 합계"]).toBe(maximum);
    await button(work, "결과 내보내기").click();
    await button(modal, "CSV 저장").click();
    await expect(modal).toHaveCount(0);
    const lines = bridge.exports.at(-1).data.trim().split(/\r?\n/);
    expect(lines).toHaveLength(count + 1);
    expect(lines[0]).toBe('"' + key + '","total_krw 합계"');
    expect(lines[1]).toBe('"' + groups[0][key] + '","' + maximum + '"');
  }
  await button(work, "결과 내보내기").click();
  await scope.selectOption("page");
  await button(modal, "JSON 저장").click();
  await expect(modal).toHaveCount(0);
  const records = JSON.parse(bridge.exports.at(-1).data);
  expect(records).toHaveLength(60);
  expect(records[1]).toMatchObject({ id: 2, id_2: 8, total_krw: 100000 });
});

test("MariaDB에서 한 번 검색한 주문 번호와 옵션이 페이지를 넘기고 다른 탭에 다녀와도 유지된다", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const work = await open(page, bridge);
  const search = work.getByRole("search");
  const field = search.getByRole("textbox");
  await page.keyboard.press("ControlOrMeta+f");
  await field.fill("Q-10010");
  await expect(work.locator(".current-cell")).toHaveText("Q-10010");
  const branch = source(page, "Local MariaDB");
  await button(branch, "Local MariaDB").click();
  await button(branch, "orders").click();
  await expect(cell(work, "Q-10001")).toBeVisible();
  await expect(search).toBeHidden();
  const invoke = bridge.invoke;
  const offsets = [];
  bridge.invoke = async (cmd, args) => {
    if (cmd === "run" && args.request?.action === "browse")
      offsets.push(args.request.offset);
    return invoke(cmd, args);
  };
  await page.keyboard.press("ControlOrMeta+f");
  const status = search.getByRole("status");
  await field.fill("Q-10256");
  const options = ["대소문자 구분", "셀 전체 일치"];
  for (const option of options) await button(search, option).click();
  for (const start of ["1 – 100", "101 – 200"]) {
    await expect(work.locator(".result-foot b")).toHaveText(start);
    await expect(field).toHaveValue("Q-10256");
    await expect(status).toHaveText("현재 100행에서 일치 없음");
    await button(work, "다음 페이지").click();
  }
  await expect(status).toHaveText("현재 56행 · 1 / 1");
  await expect(work.locator(".current-cell mark")).toHaveText("Q-10256");
  await expect(work.locator(".current-cell")).toBeInViewport({ ratio: 0.95 });
  await page.keyboard.press("ControlOrMeta+1");
  await expect(field).toHaveValue("Q-10010");
  await expect(work.locator(".current-cell")).toHaveText("Q-10010");
  // Let the previous grid's pending scroll-end run while its tab is hidden.
  await page.waitForTimeout(200);
  await page.keyboard.press("ControlOrMeta+2");
  await expect(field).toHaveValue("Q-10256");
  await expect(work.locator(".current-cell mark")).toHaveText("Q-10256");
  await expect(work.locator(".current-cell")).toBeInViewport({ ratio: 0.95 });
  await expect(work.locator(".result-foot")).toContainText("256행");
  for (const option of options)
    await expect(button(search, option)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  await button(work, "이전 페이지").click();
  await expect(status).toHaveText("현재 100행에서 일치 없음");
  await expect(work.locator(".current-cell mark")).toHaveCount(0);
  expect(offsets).toEqual([100, 200, 100]);
  await field.press("Escape");
  await expect(work.getByRole("grid")).toBeFocused();
});

test("탭을 마우스로 오가도 사용자가 직접 스크롤한 행을 그대로 표시한다", async ({
  page,
  bridge,
}) => {
  const work = await open(page, bridge);
  await cell(work, "Q-10001").click();
  await button(source(page, "Local MySQL"), "customers").click();
  await expect(cell(work, "김민서")).toBeVisible();
  const strip = page.locator(".tabstrip");
  await button(strip, "orders").click();
  const grid = work.getByRole("grid");
  await grid.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(cell(work, "Q-10100")).toBeInViewport();
  await button(strip, "customers").click();
  await expect(cell(work, "김민서")).toBeVisible();
  await page.waitForTimeout(200);
  // Locator assertions alone would miss a flash of empty rows on return.
  await page.evaluate(() => {
    const active = () => document.querySelector(".workspace:not([hidden])");
    const previous = active();
    window.firstGridFrame = new Promise((resolve) => {
      function sample() {
        const next = active();
        if (!next || next === previous) return requestAnimationFrame(sample);
        const grid = next.querySelector('[role="grid"]');
        const row = grid?.querySelector('[data-grid-row="99"]');
        resolve(
          !!row &&
            row.getBoundingClientRect().top <
              grid.getBoundingClientRect().bottom,
        );
      }
      requestAnimationFrame(sample);
    });
  });
  await button(strip, "orders").click();
  expect(await page.evaluate(() => window.firstGridFrame)).toBe(true);
  await expect(cell(work, "Q-10100")).toBeInViewport();
  await expect(work.locator(".result-foot")).toContainText("1행 · order_no");
});

for (const [name, target] of [
  ["Local PostgreSQL", "public.customers.id"],
  ["Local SQL Server", "dbo.customers.id"],
  ["Local MariaDB", "quarry_demo.customers.id"],
  ["Local MySQL", null],
]) {
  test(
    name +
      " · 선언된 관계로만 새 고객 탭을 열고 원본 필터와 기존 고객 탭을 보존한다",
    async ({ page, bridge }) => {
      const work = await open(page, bridge, name, "customers");
      await filter(work, "id = 1");
      await expect(work.locator(".result-count")).toHaveText("1행");
      await button(
        source(page, name),
        name === "Local PostgreSQL" ? "public.orders" : "orders",
      ).click();
      await expect(work.locator(".result-count")).toHaveText("100행");
      await filter(work, "id = 256");
      await expect(cell(work, "Q-10256")).toBeVisible();
      await cell(work, "16").click({ button: "right" });
      const link = work.getByRole("menuitem", {
        name: "customers에서 id = 16 열기",
      });
      if (target) {
        await link.click();
        await expect(cell(work, "gold")).toBeVisible();
        await expect(work.locator(".result-count")).toHaveText("1행");
        await expect(page.locator(".tab")).toHaveCount(3);
        await page.keyboard.press("ControlOrMeta+1");
        await expect(work.getByLabel("필터 조건")).toHaveText("id = 1");
        await page.keyboard.press("ControlOrMeta+2");
        await expect(work.getByLabel("필터 조건")).toHaveText("id = 256");
        await expect(work.locator(".current-cell")).toHaveText("16");
      } else {
        await expect(work.getByRole("menu")).toBeVisible();
        await expect(link).toHaveCount(0);
        await page.keyboard.press("Escape");
      }
      await button(work, "구조").click();
      await expect(cell(work, "customer_id")).toBeVisible();
      if (target) await expect(cell(work, target)).toBeVisible();
      else await expect(work.getByText("참조 대상")).toHaveCount(0);
    },
  );
}

test("MongoDB · 서울 주문은 고객 ID로 묶고 이름으로 읽으며 두 정보 모두 내보낸다", async ({
  page,
  bridge,
}) => {
  const work = await open(page, bridge, "Local MongoDB");
  await filter(work, '{"customer.city":"서울"}');
  await expect(work.locator(".result-count")).toHaveText("34행");
  await button(work, "차트").click();
  const group = work.getByLabel("그룹", { exact: true });
  await group.selectOption({ label: "customer.id" });
  const labels = work.getByLabel("표시명", { exact: true });
  await expect(labels.locator("option:checked")).toHaveText("customer.name");
  await work
    .getByLabel("집계", { exact: true })
    .selectOption({ label: "total 합계" });
  const names = work.locator(".bar-line > span");
  await expect(names).toHaveText(["정예린", "김민서"]);
  await expect(work.locator(".bar-line b")).toHaveText([
    "1,485,000",
    "1,360,000",
  ]);
  await expect(names.first()).toHaveAttribute("title", /정예린 · [0-9a-f]{24}/);
  await labels.selectOption({ label: "그룹 값" });
  await expect(names.first()).toHaveText(/^[0-9a-f]{24}$/);
  await labels.selectOption({ label: "customer.name" });
  await button(work, "내보내기").click();
  await button(page.getByRole("dialog"), "JSON 저장").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const groups = JSON.parse(bridge.exports.at(-1).data);
  expect(groups.map((g) => [g["customer.name"], g["total 합계"]])).toEqual([
    ["정예린", 1485000],
    ["김민서", 1360000],
  ]);
  expect(groups[0]["customer.id"].$oid).toHaveLength(24);
  await button(work, "데이터").click();
  await cell(work, "Q-10001").click();
  await page.keyboard.press("Shift+ArrowRight");
  await button(work, "내보내기").click();
  await button(page.getByRole("dialog"), "JSON 저장").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(JSON.parse(bridge.exports.at(-1).data)).toEqual([
    { orderNo: "Q-10001", status: "paid" },
  ]);
});

test("MongoDB · 선택한 12행과 100건 전체 복사, 두 테마의 JSON 구문 색상", async ({
  page,
  bridge,
  readClipboard,
}) => {
  const work = await open(page, bridge, "Local MongoDB");
  const panel = work.locator(".jsonview");
  await cell(work, "Q-10012").click();
  await button(work, "JSON").click();
  await expect(panel.locator("header")).toContainText("현재 페이지 100건");
  const current = panel.locator(".json-entry[aria-current=true]");
  const order = current.getByText('"Q-10012"', { exact: true });
  const status = current.getByText('"pending"', { exact: true });
  for (const theme of ["Light", "Dark"]) {
    await button(page, "환경 설정").click();
    await button(page, theme + " Modern 2026").click();
    await button(page, "완료").click();
    await expect(order).toBeInViewport({ ratio: 1 });
    await expect(status).toBeInViewport({ ratio: 1 });
    const colors = await current.evaluate((el) =>
      [
        el.querySelector(".query-name"),
        el.querySelector(".query-string"),
        el,
      ].map((node) => getComputedStyle(node).color),
    );
    expect(new Set(colors).size).toBe(3);
  }
  await panel.evaluate((el) => (el.scrollTop = 0));
  await expect(order).not.toBeInViewport();
  await button(panel, "12행").click();
  await expect(order).toBeInViewport({ ratio: 1 });
  await button(panel, "현재 페이지 복사").click();
  await expect
    .poll(readClipboard)
    .toBe(await panel.locator("pre").textContent());
  const all = JSON.parse(await readClipboard());
  expect(all).toHaveLength(100);
  expect(all[11]).toMatchObject({ orderNo: "Q-10012", status: "pending" });
  await button(work, "데이터").click();
  await expect(work.locator(".current-cell")).toHaveText("Q-10012");
  await cell(work, "Q-10007").click();
  await button(work, "JSON").click();
  await expect(current.getByText('"Q-10007"', { exact: true })).toBeInViewport({
    ratio: 1,
  });
});

test("MySQL · 창이 작아도 같은 자리를 누르면 같은 보기로 전환된다", async ({
  page,
  bridge,
}) => {
  const work = await open(page, bridge);
  const bar = work.locator(".toolrow");
  const positions = () =>
    bar.locator(".segments button").evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return [r.x, r.y, r.width, r.height];
      }),
    );
  await page.evaluate(() => document.fonts.ready);
  const initial = await positions();
  expect(initial.length).toBe(4);
  for (const index of [1, 3, 1, 2, 0]) {
    const [x, y, width, height] = initial[index];
    await page.mouse.click(x + width / 2, y + height / 2);
    await expect(bar.locator(".segments button").nth(index)).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(bar.locator(".segments button span:visible")).toHaveCount(4);
    expect(await positions()).toEqual(initial);
    expect(
      await bar.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    if (index === 3) await expect(cell(work, "customer_id")).toBeVisible();
  }
});

test("MySQL · 천 단위는 열마다 설정하고 복사, JSON과 CSV에는 부호와 원래 자릿수를 보존한다", async ({
  page,
  bridge,
  readClipboard,
}) => {
  const work = await open(page, bridge);
  await run(
    page,
    work,
    "SELECT 1234567 AS id, 6293100 AS net_krw, CAST('-12345678901234567890.0300' AS DECIMAL(25,4)) AS exact_value UNION ALL SELECT 7654321, -2141200, 98.0500;",
  );
  const toggle = work.getByRole("menuitemcheckbox", { name: "천 단위 구분" });
  await cell(work, "6293100").click({ button: "right" });
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(cell(work, "1234567")).toBeVisible();
  await expect(cell(work, "6,293,100")).toBeVisible();
  await expect(cell(work, "-2,141,200")).toBeVisible();
  await work
    .getByRole("columnheader", { name: "exact_value" })
    .click({ button: "right" });
  await toggle.click();
  const formatted = cell(work, "-12,345,678,901,234,567,890.0300");
  await formatted.click();
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(readClipboard).toBe("-12345678901234567890.0300");
  await button(work, "JSON").click();
  const records = JSON.parse(await work.locator(".jsonview pre").textContent());
  expect(records[0]).toEqual({
    id: 1234567,
    net_krw: 6293100,
    exact_value: "-12345678901234567890.0300",
  });
  await button(work, "데이터").click();
  await button(work, "결과 내보내기").click();
  await button(page.getByRole("dialog"), "CSV 저장").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(bridge.exports.at(-1).data).toContain(
    '"1234567","6293100","-12345678901234567890.0300"',
  );
  await formatted.click({ button: "right" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(cell(work, "-12345678901234567890.0300")).toBeVisible();
  await expect(cell(work, "6,293,100")).toBeVisible();
});

test("넘친 탭에서 미저장 콘솔로 이동하고 넓은 창에서는 탭 수를 숨긴다", async ({
  page,
  bridge,
}) => {
  const work = await open(page, bridge);
  await button(work, "콘솔 열기").click();
  const editor = work.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText("SELECT 123;");
  for (const name of ["Local MongoDB", "Local MariaDB"]) {
    const branch = source(page, name);
    await button(branch, name).click();
    await button(branch, "orders").click();
  }
  await button(source(page, "Local MariaDB"), "payments").click();
  const trigger = button(page.locator(".titlebar"), "빠른 전환");
  await expect(trigger).toContainText("5개 탭");
  await expect(trigger.locator(".dot")).toBeVisible();
  await expect(trigger).toHaveAttribute("title", /미저장 1개/);
  const orders = page.locator(".tabstrip .tab").filter({ hasText: "orders" });
  await expect(orders.locator(".tab-context")).toHaveText([
    "Local MySQL",
    "Local MongoDB",
    "Local MariaDB",
  ]);
  const mongo = orders.nth(1).locator(".tab-label > span");
  await expect(mongo).toBeInViewport({ ratio: 0.98 });
  await expect
    .poll(() => mongo.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await trigger.click();
  await page
    .getByRole("option", { name: /콘솔 1.*Local MySQL.*미저장/ })
    .click();
  await expect(editor).toHaveText("SELECT 123;");
  await expect(trigger.locator(".dot")).toHaveCount(0);
  await page.setViewportSize({ width: 1750, height: 890 });
  await expect(trigger).toContainText("빠른 전환");
});
