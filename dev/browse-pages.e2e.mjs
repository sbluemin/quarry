import { randomUUID } from "node:crypto";
import { test, expect } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const cell = (root, name) => root.getByRole("gridcell", { name, exact: true });
const selected = (work) => work.locator(".current-cell");
const position = (work) => work.getByLabel("행 번호", { exact: true });
const range = (work) => work.locator(".result-foot b");

async function openOrders(page, bridge, name = "Local MySQL") {
  const requests = [];
  const invoke = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (args?.request?.action === "browse") requests.push(args.request);
    return invoke(cmd, args);
  };
  await bridge.invoke("add_demos");
  await page.goto("/");
  const tree = page.locator(".tree");
  await button(tree, name).click();
  await button(
    tree,
    name === "Local PostgreSQL" ? "public.orders" : "orders",
  ).click();
  const work = page.locator(".workspace:not([hidden])");
  await cell(work, "Q-10001").click();
  return { work, requests };
}

async function enterRow(work, n) {
  const field = position(work);
  await expect(field).toBeFocused();
  await field.fill(String(n));
  await field.press("Enter");
}

test.use({ viewport: { width: 1024, height: 680 } });

test("행 번호로 이동 · 현재 페이지는 추가 조회 없이, 없는 행은 위치와 입력 포커스 보존", async ({
  page,
  bridge,
}) => {
  const { work, requests } = await openOrders(page, bridge);
  await page.keyboard.press("ControlOrMeta+g");
  await enterRow(work, "1,00");
  await expect(work.getByRole("alert")).toContainText("행 번호");
  await enterRow(work, 95);
  await expect(selected(work)).toHaveText("Q-10095");
  await expect(selected(work)).toBeInViewport();
  await expect(work.getByRole("grid")).toBeFocused();
  await button(work, "행으로 이동 · 1 – 100").click();
  await enterRow(work, 256);
  await expect(selected(work)).toHaveText("Q-10256");
  await expect(selected(work)).toBeInViewport();
  await expect(range(work)).toHaveText("201 – 256");
  await page.keyboard.press("ControlOrMeta+g");
  await enterRow(work, 257);
  await expect(work.getByRole("alert")).toContainText("257번째");
  await enterRow(work, 401);
  await expect(work.getByRole("alert")).toContainText("401번째");
  await expect(position(work)).toBeFocused();
  await expect(selected(work)).toHaveText("Q-10256");
  await expect(selected(work)).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(work.getByRole("grid")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(selected(work)).toHaveText("Q-10255");
  await button(work, "이전 페이지").click();
  await expect(range(work)).toHaveText("101 – 200");
  expect(requests.map((r) => r.offset)).toEqual([0, 200, 400, 100]);
});

test("페이지 크기 변경 · 필터 결과의 순번을 기준으로 상세 패널과 활성 열 유지", async ({
  page,
  bridge,
}) => {
  const { work, requests } = await openOrders(page, bridge, "Local MariaDB");
  const filter = work.getByLabel("필터 조건");
  await filter.fill("id > 10");
  await filter.press("Enter");
  await cell(work, "Q-10011").click();
  await page.keyboard.press("ControlOrMeta+g");
  await enterRow(work, 217);
  await expect(selected(work)).toHaveText("Q-10227");
  await page.keyboard.press("Enter");
  const inspector = work.locator(".inspector");
  await expect(inspector).toContainText("Q-10227");
  for (const [size, from] of [
    [25, 200],
    [250, 0],
    [50, 200],
  ]) {
    const previous = requests.length;
    await work.getByLabel("페이지 행 수").selectOption(String(size));
    await expect(work.getByRole("grid")).toBeFocused();
    await expect(selected(work)).toHaveText("Q-10227");
    await expect(selected(work)).toBeInViewport();
    await expect(inspector).toContainText("Q-10227");
    expect(requests.slice(previous)).toEqual([
      expect.objectContaining({ filter: "id > 10", offset: from, limit: size }),
    ]);
  }
  await page.keyboard.press("ArrowDown");
  await expect(inspector).toContainText("Q-10228");
});

test("페이지 크기 변경 · 페이지를 넘는 범위를 부분 선택으로 바꾸지 않는다", async ({
  page,
  bridge,
}) => {
  const { work } = await openOrders(page, bridge, "Local MongoDB");
  await page.keyboard.press("ControlOrMeta+g");
  await enterRow(work, 25);
  await page.keyboard.press("Shift+ArrowDown");
  await expect(selected(work)).toHaveText("Q-10026");
  await work.getByLabel("페이지 행 수").selectOption("25");
  await expect(range(work)).toHaveText("26 – 50");
  await expect(selected(work)).toHaveCount(0);
  await expect(work.locator(".result-foot")).toContainText("다시 선택");
  await expect(work.getByRole("grid")).toBeFocused();
  await page.keyboard.press("F2");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  await expect(selected(work)).toHaveCount(1);
});

test("페이지 경계를 넘는 키보드 이동 · 활성 열과 행 상세, 찾기 입력의 맥락 유지", async ({
  page,
  bridge,
}) => {
  const { work, requests } = await openOrders(page, bridge, "Local SQL Server");
  await page.keyboard.press("ControlOrMeta+g");
  await enterRow(work, 100);
  await expect(selected(work)).toHaveText("Q-10100");
  await page.keyboard.press("Enter");
  const inspector = work.locator(".inspector");
  await expect(inspector).toContainText("Q-10100");
  await page.keyboard.press("Alt+PageDown");
  await expect(selected(work)).toHaveText("Q-10101");
  await expect(inspector).toContainText("Q-10101");
  await page.keyboard.press("ArrowDown");
  await expect(selected(work)).toHaveText("Q-10102");
  await button(work, "이전 페이지").click();
  await expect(selected(work)).toHaveText("Q-10100");
  await expect(selected(work)).toBeInViewport();
  await expect(work.getByRole("grid")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+f");
  const field = work.getByRole("search").getByRole("textbox");
  await field.fill("Q-10182");
  await field.press("Alt+PageDown");
  await expect(selected(work)).toHaveText("Q-10182");
  await expect(field).toBeFocused();
  await field.press("Alt+PageUp");
  await expect(range(work)).toHaveText("1 – 100");
  await expect(selected(work)).toHaveCount(0);
  await expect(field).toBeFocused();
  expect(requests.map((r) => r.offset)).toEqual([0, 100, 0, 100, 0]);
});

test("가로로 긴 결과 · 고정 열과 생략된 열을 포함해 한 행 전체를 복사한다", async ({
  page,
  bridge,
  readClipboard,
}) => {
  const { work } = await openOrders(page, bridge);
  await button(work, "콘솔 열기").click();
  const editor = work.getByLabel("쿼리 편집기");
  const fields = Array.from({ length: 95 }, (_, i) => i + 1);
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    "SELECT id," +
      fields.map((i) => "id+" + i + " AS cost_" + i).join(",") +
      " FROM orders ORDER BY id",
  );
  await editor.press("ControlOrMeta+Enter");
  const grid = work.getByRole("grid");
  await expect(grid.getByRole("columnheader")).toHaveCount(96);
  await grid
    .getByRole("columnheader", { name: "id", exact: true })
    .click({ button: "right" });
  await page.getByText("여기까지 열 고정", { exact: true }).click();
  const first = grid.locator('[data-grid-row="0"][data-grid-col="0"]');
  await first.click();
  await page.keyboard.press("Shift+End");
  await expect(selected(work)).toHaveText("96");
  await expect(selected(work)).toBeInViewport({ ratio: 0.93 });
  await expect(first).toBeInViewport();
  await expect(
    grid.locator('[data-grid-row="0"][data-grid-col="46"]'),
  ).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+c");
  await expect
    .poll(readClipboard)
    .toBe([1, ...fields.map((i) => i + 1)].join("\t"));
  await page.keyboard.press("ArrowDown");
  await expect(selected(work)).toHaveText("97");
  await page.keyboard.press("ControlOrMeta+f");
  await button(work, "열 이름").click();
  await work.getByRole("search").getByRole("textbox").fill("cost_47");
  await expect(selected(work)).toHaveText("49");
  await expect(selected(work)).toBeInViewport({ ratio: 0.93 });
  await expect(first).toBeInViewport();
  await page.keyboard.press("Escape");

  // Leave just 23px of cost_47 beyond the frozen id. Its digits should
  // ellipsize inside that fragment, then be fully revealed on click.
  const edge = grid.locator('[data-grid-row="1"][data-grid-col="47"]');
  const frozen = await first.boundingBox();
  const stop = frozen.x + frozen.width;
  const rect = await edge.boundingBox();
  await grid.evaluate(
    (el, by) => (el.scrollLeft += by),
    rect.x + rect.width - stop - 23,
  );
  await expect
    .poll(() =>
      edge.evaluate(
        (el) =>
          el.getBoundingClientRect().left +
          parseFloat(getComputedStyle(el).paddingLeft),
      ),
    )
    .toBeGreaterThanOrEqual(stop - 1);
  await page.mouse.click(stop + 7, rect.y + 5, { button: "right" });
  const menu = work.getByRole("menu", { name: "셀 작업" });
  await expect(menu).toBeVisible();
  const bounds = await menu.boundingBox();
  const exposed = await edge.boundingBox();
  expect(
    bounds.y >= exposed.y + exposed.height ||
      bounds.y + bounds.height <= exposed.y ||
      bounds.x >= exposed.x + exposed.width ||
      bounds.x + bounds.width <= exposed.x,
  ).toBe(true);
  await page.keyboard.press("Escape");
  await grid.evaluate(
    (el, by) => (el.scrollLeft += by),
    exposed.x + exposed.width - stop - 23,
  );
  await page.mouse.click(stop + 12, rect.y + rect.height / 2);
  await expect
    .poll(async () => (await edge.boundingBox()).x)
    .toBeGreaterThanOrEqual(stop - 1);
  await expect(edge).toHaveCSS("padding-left", "10px");
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(readClipboard).toBe("49");
  await grid.evaluate(
    (el, by) => (el.scrollLeft += by),
    exposed.x + exposed.width - stop - 23,
  );
  await expect
    .poll(async () => (await edge.boundingBox()).x)
    .toBeLessThan(stop);
  await page.keyboard.press("Shift+F10");
  await expect(menu).toBeVisible();
  await expect
    .poll(async () => (await edge.boundingBox()).x)
    .toBeGreaterThanOrEqual(stop - 1);
  await expect(edge).toHaveCSS("padding-left", "10px");
  await page.keyboard.press("Escape");
  await expect(grid).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(selected(work)).toHaveText("50");
});

test("표 맨 아래에서 연속으로 복사해도 알림이 다음 클릭을 가로채지 않는다", async ({
  page,
  bridge,
  readClipboard,
}) => {
  const { work } = await openOrders(page, bridge);
  await page.keyboard.press("ControlOrMeta+g");
  await enterRow(work, 80);
  await expect(selected(work)).toHaveText("Q-10080");
  const next = work.locator('[data-grid-row="79"][data-grid-col="2"]');
  const value = await next.innerText();
  const rect = await next.boundingBox();
  await page.keyboard.press("ControlOrMeta+c");
  const receipt = page.locator(".statusbar").getByRole("status");
  await expect(receipt).toHaveText("복사됨");
  await expect.poll(readClipboard).toBe("Q-10080");
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await expect(selected(work)).toHaveText(value);
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(readClipboard).toBe(value);
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("ControlOrMeta+c");
  await expect(receipt).toHaveText("1행 × 2열 복사됨");
  await expect.poll(readClipboard).toBe("Q-10080\t" + value);
  await expect(page.locator(".toast")).toHaveCount(0);
});

test("천 단위로 표시된 큰 금액은 원문과 표시값으로 찾고, 불일치 시 검색 선택을 비운다", async ({
  page,
  bridge,
  readClipboard,
}) => {
  const { work } = await openOrders(page, bridge);
  await button(work, "콘솔 열기").click();
  const editor = work.getByLabel("쿼리 편집기");
  const raw = "-9007199254740993.0300",
    shown = "-9,007,199,254,740,993.0300";
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    "SELECT CAST('" +
      raw +
      "' AS DECIMAL(23,4)) AS amount, '9007199254740993' AS tracking;",
  );
  await editor.press("ControlOrMeta+Enter");
  await cell(work, raw).click({ button: "right" });
  await work.getByRole("menuitemcheckbox", { name: "천 단위 구분" }).click();
  await cell(work, shown).click();
  await page.keyboard.press("ControlOrMeta+f");
  const search = work.getByRole("search"),
    field = search.getByRole("textbox");
  await button(search, "셀 전체 일치").click();
  for (const term of [shown, raw]) {
    await field.fill(term);
    await expect(search.getByRole("status")).toContainText("1 / 1");
    await expect(selected(work).locator("mark")).toHaveText(shown);
  }
  await field.press("Escape");
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(readClipboard).toBe(raw);
  await page.keyboard.press("ControlOrMeta+f");
  await field.fill("0993.0300");
  await expect(selected(work).locator("mark")).toHaveText("0,993.0300");
  await field.fill("0993.0301");
  await expect(search.getByRole("status")).toContainText("일치 없음");
  await expect(selected(work)).toHaveCount(0);
  await field.press("Escape");
  await expect(work.getByRole("grid")).toBeFocused();
  await expect(selected(work)).toHaveCount(0);
});

test("명시적으로 요청한 건수만 계산 · 미적용 초안 제외, 늦은 응답과 취소 무시", async ({
  page,
  bridge,
}) => {
  const { work } = await openOrders(page, bridge);
  const invoke = bridge.invoke;
  const counts = [],
    releases = [];
  bridge.invoke = async (cmd, args) => {
    if (args?.request?.action !== "count") return invoke(cmd, args);
    counts.push(args.request);
    const gate =
      counts.length > 1
        ? new Promise((resolve) => releases.push(resolve))
        : undefined;
    const result = await invoke(cmd, args);
    await gate;
    return result;
  };
  const filter = work.getByLabel("필터 조건");
  await filter.fill("id > 101");
  await filter.press("Enter");
  await cell(work, "Q-10102").click();
  await filter.fill("id > 120");
  const total = work.locator(".page-total");
  expect(counts).toHaveLength(0);
  await total.click();
  await expect(total).toHaveText("총 155행");
  expect(counts).toEqual([
    {
      action: "count",
      database: "quarry_demo",
      schema: "",
      object: "orders",
      filter: "id > 101",
    },
  ]);
  await expect(filter).toHaveText("id > 120");
  await expect(selected(work)).toHaveText("Q-10102");
  await total.click();
  await expect(total).toHaveText("대기 취소");
  await total.click();
  await expect(total).toHaveText("총 155행");
  releases[0]();
  await total.click();
  await expect(total).toHaveText("대기 취소");
  await filter.press("Enter");
  await expect(range(work)).toHaveText("1 – 100");
  await expect(cell(work, "Q-10121")).toBeVisible();
  releases[1]();
  await expect(total).toHaveText("전체 행 수");
  await total.click();
  await expect.poll(() => releases.length).toBe(3);
  releases[2]();
  await expect(total).toHaveText("총 136행");
  await button(work, "다음 페이지").click();
  await expect(range(work)).toHaveText("101 – 136");
  await expect(total).toHaveText("총 136행");
  expect(counts.map((r) => r.filter)).toEqual([
    "id > 101",
    "id > 101",
    "id > 101",
    "id > 120",
  ]);
});

test("전체 건수로 양 끝을 확인하고 저장 시점의 실제 건수와 달라지면 이전 값을 지운다", async ({
  page,
  bridge,
}) => {
  const { work, requests } = await openOrders(page, bridge);
  const total = work.locator(".page-total");
  await total.click();
  await expect(total).toHaveText("총 256행");
  await expect(work.getByRole("grid")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+g");
  await button(work, "마지막 행 · 256").click();
  await expect(selected(work)).toHaveText("Q-10256");
  await expect(work.getByRole("grid")).toBeFocused();
  await button(work, "행으로 이동 · 201 – 256").click();
  await button(work, "첫 행").click();
  await expect(selected(work)).toHaveText("Q-10001");
  expect(requests.map((x) => x.offset)).toEqual([0, 200, 0]);
  // Simulate an older count snapshot. The subsequent export reads the real DB.
  const invoke = bridge.invoke;
  bridge.invoke = async (cmd, args) => {
    const out = await invoke(cmd, args);
    return args?.request?.action === "count" ? { ...out, rows: [[255]] } : out;
  };
  await total.click();
  await expect(total).toHaveText("총 255행");
  const trigger = button(work, "내보내기");
  await trigger.click();
  const dialog = page.getByRole("dialog");
  const scope = dialog.getByLabel("저장 범위");
  await scope.selectOption("all");
  await expect(scope.locator("option:checked")).toHaveText(
    "전체 결과 · 직전 집계 255행",
  );
  await button(dialog, "JSON 저장").click();
  await expect(page.locator(".toast")).toContainText(
    "직전 집계 255행 · 실제 256행",
  );
  await expect(trigger).toBeFocused();
  await expect(total).toHaveText("전체 행 수");
  await expect(selected(work)).toHaveText("Q-10001");
});

async function redisPage({ page, bridge }, engine, data, seed, check) {
  const { id, name } = (await bridge.invoke("add_demos")).find(
    (p) => p.engine === engine,
  );
  const key = "quarry-pages:{0}:" + randomUUID();
  const run = (request) =>
    bridge.invoke("run", {
      id,
      request: { object: key, database: "0", confirmed: true, ...request },
    });
  const execute = (query) => run({ action: "execute", query });
  const requests = [];
  const invoke = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    const r = args?.request;
    if (r?.object === key && r.action === "browse") requests.push(r);
    return invoke(cmd, args);
  };
  await run({ action: "insert", data: { ...data, ttl: 600 } });
  try {
    await execute(seed(key));
    await page.goto("/");
    await button(page.locator(".source-tree"), name).click();
    const pattern = page.getByPlaceholder(/SCAN/).first();
    await pattern.fill(key);
    await pattern.press("Enter");
    await page.locator(".leaf", { hasText: key }).click();
    const work = page.locator(".workspace:not([hidden])");
    await expect(work.getByRole("grid")).toBeVisible();
    await check(work, requests);
  } finally {
    await execute("DEL " + key);
  }
}

test("Redis 리스트 · 0부터 시작하는 인덱스와 마지막 값의 편집 대상", async ({
  page,
  bridge,
}) => {
  await redisPage(
    { page, bridge },
    "redisCluster",
    { type: "list", value: "v0" },
    (key) =>
      "RPUSH " +
      key +
      " " +
      Array.from({ length: 252 }, (_, i) => "v" + (i + 1)).join(" "),
    async (work, requests) => {
      await cell(work, "v0").click();
      await page.keyboard.press("ControlOrMeta+g");
      const field = work.getByLabel("리스트 인덱스", { exact: true });
      await expect(field).toHaveValue("0");
      await button(work, "마지막 · 252").click();
      await expect(selected(work)).toHaveText("v252");
      await expect(range(work)).toHaveText("201 – 253");
      await page.keyboard.press("F2");
      await expect(page.getByRole("dialog")).toContainText("인덱스 252");
      await page.keyboard.press("Escape");
      await work.getByLabel("페이지 행 수").selectOption("25");
      await expect(range(work)).toHaveText("251 – 253");
      await expect(selected(work)).toHaveText("v252");
      await page.keyboard.press("ControlOrMeta+g");
      await expect(field).toHaveValue("252");
      await field.press("Escape");
      await page.keyboard.press("ArrowUp");
      await expect(selected(work)).toHaveText("v251");
      await page.keyboard.press("ControlOrMeta+g");
      await field.fill("253");
      await field.press("Enter");
      await expect(work.getByRole("alert")).toContainText("인덱스 253");
      await field.fill("0");
      await field.press("Enter");
      await expect(selected(work)).toHaveText("v0");
      expect(requests.map((r) => r.offset)).toEqual([0, 200, 250, 0]);
    },
  );
});

test("Redis 정렬 집합 · 처음부터 점수순, 한 번에 반전하고 현재 순서로 이동", async ({
  page,
  bridge,
}) => {
  await redisPage(
    { page, bridge },
    "redis",
    { type: "zset", value: "v0", score: 0 },
    (key) =>
      "ZADD " +
      key +
      " " +
      Array.from({ length: 104 }, (_, i) => i + 1 + " v" + (i + 1)).join(" "),
    async (work, requests) => {
      const score = work.getByRole("columnheader", { name: "score" });
      await expect(score).toHaveAttribute("aria-sort", "ascending");
      await button(work, "낮은 점수순").click();
      await cell(work, "v104").click();
      await expect(score).toHaveAttribute("aria-sort", "descending");
      await page.keyboard.press("ControlOrMeta+g");
      await enterRow(work, 103);
      await expect(selected(work)).toHaveText("v2");
      await work.getByLabel("페이지 행 수").selectOption("25");
      await expect(work.getByLabel("페이지 행 수")).toHaveValue("25");
      await expect(selected(work)).toHaveText("v2");
      await score.getByRole("button").click();
      await expect(cell(work, "v0")).toBeVisible();
      await expect(score).toHaveAttribute("aria-sort", "ascending");
      await button(work, "member").click();
      await expect(work.locator(".result-foot")).toContainText(
        "25행 × 1열 선택",
      );
      expect(requests.map(({ offset, desc }) => [offset, desc])).toEqual([
        [0, false],
        [0, true],
        [100, true],
        [100, true],
        [0, false],
      ]);
    },
  );
});

for (const method of ["Shift+Space", "행 번호 클릭"]) {
  test(`한 열의 명시적 행 선택 · ${method} 후 해당 주문만 내보낸다`, async ({
    page,
    bridge,
  }) => {
    const { work } = await openOrders(page, bridge);
    await button(work, "콘솔 열기").click();
    const editor = work.getByLabel("쿼리 편집기");
    await editor.press("ControlOrMeta+a");
    await page.keyboard.insertText(
      "SELECT order_no FROM orders WHERE id BETWEEN 254 AND 256 ORDER BY id",
    );
    await editor.press("ControlOrMeta+Enter");
    const grid = work.getByRole("grid");
    await cell(grid, "Q-10255").click();
    const dialog = page.getByRole("dialog");
    async function exportJson() {
      await button(work, "결과 내보내기").click();
      await button(dialog, "JSON 저장").click();
      await expect(dialog).toHaveCount(0);
      return JSON.parse(bridge.exports.at(-1).data);
    }

    const orders = ["Q-10254", "Q-10255", "Q-10256"].map((order_no) => ({
      order_no,
    }));
    expect(await exportJson()).toEqual(orders);
    if (method === "Shift+Space") await grid.press("Shift+Space");
    else await grid.getByRole("rowheader", { name: "2", exact: true }).click();
    expect(await exportJson()).toEqual([orders[1]]);
    await grid.press("Escape");
    expect(await exportJson()).toEqual(orders);
  });
}

test("한 행의 명시적 열 선택은 한 셀만 내보내고 단순 포커스와 구별", async ({
  page,
  bridge,
}) => {
  const { work } = await openOrders(page, bridge);
  const filter = work.getByLabel("필터 조건");
  await filter.fill("id=256");
  await filter.press("Enter");
  await cell(work, "Q-10256").click();
  const dialog = page.getByRole("dialog");
  const scope = dialog.getByLabel("저장 범위");
  await button(work, "내보내기").click();
  await expect(scope).toHaveValue("page");
  await dialog.press("Escape");
  await work
    .getByRole("columnheader", { name: "order_no", exact: true })
    .click({ button: "right" });
  await page.getByRole("menuitem", { name: "이 열 선택", exact: true }).click();
  const grid = work.getByRole("grid");
  for (const [format, key] of [
    ["CSV", "Shift+ArrowDown"],
    ["JSON", "Shift+ArrowUp"],
  ]) {
    await grid.press(key);
    await button(work, "내보내기").click();
    await expect(scope).toHaveValue("cells");
    await expect(scope.locator("option:checked")).toHaveText(
      "선택 영역 · 1행 × 1열 (order_no)",
    );
    await button(dialog, format + " 저장").click();
    await expect(dialog).toHaveCount(0);
  }
  expect(bridge.exports[0].data).toBe('\ufeff"order_no"\r\n"Q-10256"');
  expect(JSON.parse(bridge.exports[1].data)).toEqual([{ order_no: "Q-10256" }]);
  await grid.press("Escape");
  await button(work, "내보내기").click();
  await expect(scope).toHaveValue("page");
});

test("다른 탭에서 응답을 받아도 이동할 행이 보이고 키보드가 이어짐", async ({
  page,
  bridge,
}) => {
  const { work, requests } = await openOrders(page, bridge);
  await button(page.locator(".tree"), "customers").click();
  await cell(work, "김민서").click();
  await page.keyboard.press("ControlOrMeta+1");
  const invoke = bridge.invoke;
  let release;
  const blocked = new Promise((resolve) => {
    release = resolve;
  });
  bridge.invoke = async (cmd, args) => {
    const result = await invoke(cmd, args);
    if (args?.request?.offset === 100) await blocked;
    return result;
  };
  await page.keyboard.press("ControlOrMeta+g");
  await enterRow(work, 179);
  try {
    await page.keyboard.press("ControlOrMeta+2");
    await expect(cell(work, "김민서")).toBeVisible();
  } finally {
    release();
  }
  await expect(page.locator(".workspace[hidden] .result-foot b")).toHaveText(
    "101 – 200",
  );
  await page.keyboard.press("ControlOrMeta+1");
  await expect(selected(work)).toHaveText("Q-10179");
  await expect(selected(work)).toBeInViewport();
  await page.keyboard.press("ArrowDown");
  await expect(selected(work)).toHaveText("Q-10180");
  expect(
    requests.filter((r) => r.object === "orders").map((r) => r.offset),
  ).toEqual([0, 100]);
});

test("필터에서 행 이동 후 다른 탭에 입력 중이어도 복귀 시 이동한 값을 바로 복사", async ({
  page,
  bridge,
  readClipboard,
}) => {
  const { work, requests } = await openOrders(page, bridge);
  const filter = work.getByLabel("필터 조건");
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(readClipboard).toBe("Q-10001");
  await button(page.locator(".tree"), "customers").click();
  await cell(work, "김민서").click();
  await page.keyboard.press("ControlOrMeta+1");
  await filter.fill("id > 0");
  await filter.press("Enter");
  await expect(work.getByText("적용됨")).toBeVisible();
  await expect(filter).toBeFocused();
  const invoke = bridge.invoke;
  const gate = Promise.withResolvers();
  bridge.invoke = async (cmd, args) => {
    const response = await invoke(cmd, args);
    if (args?.request?.offset === 100) await gate.promise;
    return response;
  };
  await button(work, "행으로 이동 · 1 – 100").click();
  await enterRow(work, 179);
  try {
    await page.keyboard.press("ControlOrMeta+2");
    await filter.fill("name = ");
  } finally {
    gate.resolve();
  }
  await expect(page.locator(".workspace[hidden] .result-foot b")).toHaveText(
    "101 – 200",
  );
  await expect(filter).toBeFocused();
  await page.keyboard.insertText("'김민서'");
  await expect(filter).toHaveText("name = '김민서'");
  await page.keyboard.press("ControlOrMeta+1");
  await expect(selected(work)).toHaveText("179");
  await expect(selected(work)).toBeInViewport();
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(readClipboard, { timeout: 1500 }).toBe("179");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(readClipboard).toBe("Q-10179");
  expect(requests.filter((r) => r.offset === 100)).toHaveLength(1);
});

test("조건 해제와 셀 메뉴 조회 후 바로 첫 행에서 탐색", async ({
  page,
  bridge,
}) => {
  const { work } = await openOrders(page, bridge);
  const filter = work.getByLabel("필터 조건");
  await filter.fill("id < 0");
  await filter.press("Enter");
  const reset = button(work, "조건 지우고 다시 조회");
  const grid = work.getByRole("grid");
  await reset.hover();
  await page.mouse.down();
  // WebKit can focus the old, empty grid before the click starts the lookup.
  await expect(reset).toBeFocused();
  await page.mouse.up();
  await expect(grid).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(selected(work)).toHaveText("2");
  await cell(work, "paid").first().click({ button: "right" });
  await page
    .getByRole("menuitem", { name: "이 값으로 필터", exact: true })
    .click();
  await expect(filter).toContainText("paid");
  await expect(work.locator(".result-count")).toHaveText("70행");
  await expect(grid).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(selected(work)).toHaveText("4");
});

test("빈 표 재조회 중 누른 방향키가 이전 필터로 돌아가지 않고 새 입력은 유지된다", async ({
  page,
  bridge,
}) => {
  const { work } = await openOrders(page, bridge, "Local PostgreSQL");
  const filter = work.getByLabel("필터 조건");
  const grid = work.getByRole("grid");
  const invoke = bridge.invoke;
  for (const edit of [false, true]) {
    await filter.fill("id < 0");
    await filter.press("Enter");
    const reset = button(work, "조건 지우고 다시 조회");
    await expect(reset).toBeVisible();
    const gate = Promise.withResolvers();
    bridge.invoke = async (cmd, args) => {
      const response = await invoke(cmd, args);
      if (args?.request?.action === "browse") await gate.promise;
      return response;
    };
    try {
      await reset.click();
      await expect(work.locator(".result-body")).toHaveAttribute(
        "aria-busy",
        "true",
      );
      if (edit) {
        await filter.click();
        await page.keyboard.insertText("status");
      } else {
        await page.keyboard.press("ArrowDown");
      }
    } finally {
      gate.resolve();
      bridge.invoke = invoke;
    }
    await expect(cell(work, "Q-10001")).toBeVisible();
    if (edit) {
      await expect(filter).toBeFocused();
      await expect(filter).toContainText("status");
    } else {
      await expect(grid).toBeFocused();
      await expect(selected(work)).toHaveText("1");
      await page.keyboard.press("ArrowDown");
      await expect(selected(work)).toHaveText("2");
    }
  }
});
