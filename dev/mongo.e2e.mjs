import { randomBytes } from "node:crypto";
import { test, expect } from "./ui-fixture.mjs";

async function openOrders(page, bridge) {
  const profiles = await bridge.invoke("add_demos");
  const profile = profiles.find((p) => p.engine === "mongodb");
  await page.goto("/");
  const tree = page.locator(".tree");
  await tree.getByRole("button", { name: profile.name, exact: true }).click();
  await tree.getByRole("button", { name: "orders", exact: true }).click();
  const workspace = page.locator(".workspace:not([hidden])");
  await expect(
    workspace.getByRole("button", { name: "orderNo", exact: true }),
  ).toBeVisible();
  return { workspace, profile };
}

async function filterBy(workspace, query) {
  const filter = workspace.getByLabel("필터 조건");
  await filter.fill(JSON.stringify(query));
  await filter.press("Enter");
}

test("MongoDB · 페이지 이동, 문서 필터, 인덱스, 집계 콘솔", async ({
  page,
  bridge,
}) => {
  const { workspace } = await openOrders(page, bridge);
  await workspace.getByLabel("페이지 행 수").selectOption("25");
  const range = workspace.locator(".result-foot b");
  await expect(range).toHaveText("1 – 25");
  await workspace.getByRole("button", { name: "다음 페이지" }).click();
  await expect(range).toHaveText("26 – 50");
  await filterBy(workspace, { orderNo: "Q-10001", "customer.name": "김민서" });
  await expect(range).toHaveText("1 – 1");
  await expect(
    workspace.getByRole("gridcell", { name: "paid", exact: true }),
  ).toBeVisible();
  await workspace.getByRole("button", { name: "JSON", exact: true }).click();
  const json = workspace.locator(".jsonview pre");
  await expect(json).toContainText("Q-10001");
  const [order] = JSON.parse(await json.innerText());
  expect(order._id.$oid).toMatch(/^[a-f\d]{24}$/);
  expect(order.items[0].name).toBe("아카이브 노트 A5");
  await workspace.getByRole("button", { name: "인덱스" }).click();
  await expect(
    workspace.getByRole("gridcell", { name: "status_1_createdAt_-1" }),
  ).toBeVisible();

  await workspace
    .getByRole("button", { name: "콘솔 열기", exact: true })
    .click();
  const editor = workspace.getByLabel("쿼리 편집기");
  await editor.click();
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    JSON.stringify({
      aggregate: "orders",
      pipeline: [
        { $match: { orderNo: "Q-10001" } },
        {
          $project: {
            _id: 0,
            buyer: "$customer.name",
            count: { $size: "$items" },
          },
        },
      ],
    }),
  );
  await workspace.getByRole("button", { name: /^실행/ }).click();
  await expect(
    workspace.getByRole("columnheader", { name: /buyer/ }),
  ).toBeVisible();
  await expect(
    workspace.getByRole("gridcell", { name: "김민서", exact: true }),
  ).toBeVisible();
  await expect(workspace.locator(".result-count")).toHaveText("1행");
});

test("MongoDB · 문서 편집기에서 중복 키와 잘못된 쉼표를 고쳐 비교한다", async ({
  page,
  bridge,
}) => {
  const { workspace: w, profile } = await openOrders(page, bridge);
  await w.getByRole("gridcell", { name: "Q-10012", exact: true }).click();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("F2");
  const d = page.getByRole("dialog", { name: "문서 수정" });
  const editor = d.getByLabel("Extended JSON");
  await expect(editor).toBeFocused();
  await expect(editor.locator(".cm-activeLine")).toContainText('"status"');
  // CodeMirror only mounts the visible lines of a long document.
  const {
    documents: [original],
  } = await bridge.invoke("run", {
    id: profile.id,
    request: {
      action: "browse",
      object: "orders",
      database: profile.database,
      filter: JSON.stringify({ orderNo: "Q-10012" }),
      limit: 1,
    },
  });
  const draft = { ...original, quantity: 4 };
  const compact = JSON.stringify(draft);
  const start = compact.slice(0, -1);
  const format = d.getByRole("button", { name: "정렬" });
  await editor.fill(start + ',\n"quantity":5}');
  await format.click();
  await expect(d.getByRole("alert")).toContainText(
    '2행 · 같은 객체에 "quantity"',
  );
  await expect(editor).toBeFocused();
  expect(await page.evaluate(() => getSelection().toString())).toBe(
    '"quantity"',
  );
  await editor.fill(start + ",}");
  await d.getByRole("button", { name: "변경 비교" }).click();
  await expect(d.getByRole("alert")).toContainText("쉼표");
  await editor.fill(JSON.stringify(original));
  await editor.press("Meta+Enter");
  await expect(d.getByRole("alert")).toContainText("변경된 값이 없습니다");
  await editor.fill(compact);
  await format.click();
  await editor.press("Meta+Enter");
  await expect(d.locator(".comparison")).toContainText("quantity");
  await page.keyboard.press("Escape");
  await expect(editor).toBeFocused();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "변경 버리기" }).click();
  await expect(w.getByRole("grid")).toBeFocused();
});

test("MongoDB · 긴 문서의 중복 _id를 선택하고 입력과 찾기를 유지한다", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const { workspace, profile } = await openOrders(page, bridge);
  const key = { _id: "dupe-" + randomBytes(12).toString("hex") };
  const run = (action, extra) =>
    bridge.invoke("run", {
      id: profile.id,
      request: {
        action,
        confirmed: true,
        object: "orders",
        database: profile.database,
        ...extra,
      },
    });
  page.setDefaultTimeout(5000);
  await run("insert", { data: { ...key, orderNo: key._id, status: "new" } });
  try {
    const doc = {
      ...key,
      orderNo: key._id + "-attempt",
      items: Array.from({ length: 30 }, (_, i) => ({
        code: "item-" + i,
        qty: i + 1,
      })),
    };
    await workspace.getByRole("button", { name: "문서 추가" }).click();
    const d = page.getByRole("dialog");
    const editor = d.getByLabel("Extended JSON");
    await editor.fill(JSON.stringify(doc));
    await d.getByRole("button", { name: "정렬" }).click();
    await editor.press("ControlOrMeta+End");
    await d.getByRole("button", { name: "변경 비교" }).click();
    await d.getByRole("button", { name: "문서 추가" }).click();
    await expect(d.getByRole("alert")).toContainText("이미 사용 중인 _id");
    await expect(d.locator("details")).not.toHaveAttribute("open");
    await expect(editor).toBeFocused();
    await expect
      .poll(() => page.evaluate(() => getSelection().toString()))
      .toBe(key._id);
    await expect(editor.locator(".cm-activeLine")).toBeInViewport();
    await editor.press("ControlOrMeta+f");
    await expect(
      d.getByRole("textbox", { name: "찾기", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await page.keyboard.insertText("replacement");
    await d.getByRole("button", { name: "변경 비교" }).click();
    await expect(d.locator(".comparison")).toContainText('"replacement"');
    await expect(d.locator(".comparison")).toContainText("item-29");
    await page.keyboard.press("Escape");
    await d.getByRole("button", { name: "취소", exact: true }).click();
    await page.getByRole("button", { name: "변경 버리기" }).click();
  } finally {
    await run("delete", { key });
  }
});

test("MongoDB · Extended JSON 문서 추가, 수정, 삭제", async ({
  page,
  bridge,
}) => {
  const { workspace, profile } = await openOrders(page, bridge);
  const id = randomBytes(12).toString("hex");
  const key = { _id: { $oid: id }, orderNo: "UI-" + id };
  const doc = {
    ...key,
    status: "pending",
    items: [{ name: "테스트", code: { $numberLong: "9223372036854775807" } }],
  };
  const count = workspace.locator(".result-count");
  await filterBy(workspace, key);
  await expect(count).toHaveText("0행");
  let cleanup;
  try {
    await workspace.getByRole("button", { name: "문서 추가" }).click();
    const create = page.getByRole("dialog", { name: "문서 추가" });
    await create.getByLabel("Extended JSON").fill(JSON.stringify(doc));
    await create.getByRole("button", { name: "정렬" }).click();
    await create.getByRole("button", { name: "문서 추가" }).click();
    await expect(create).toBeHidden();
    await expect(workspace.getByRole("grid")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(workspace.locator(".current-cell")).toHaveText(key.orderNo);
    await page.keyboard.press("F2");
    await expect(page.getByRole("dialog", { name: "문서 수정" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "새 문서 보기" }).click();
    await expect(workspace.getByLabel("필터 조건")).toHaveText(
      JSON.stringify({ _id: { $eq: key._id } }),
    );
    await expect(
      workspace.getByRole("gridcell", { name: key.orderNo, exact: true }),
    ).toBeVisible();
    await page.keyboard.press("Meta+1");
    await expect(workspace.getByLabel("필터 조건")).toHaveText(
      JSON.stringify(key),
    );
    await workspace
      .getByRole("gridcell", { name: "pending", exact: true })
      .click();
    await workspace.getByRole("button", { name: "선택 항목 편집" }).click();
    const edit = page.getByRole("dialog", { name: "문서 수정" });
    const field = edit.getByLabel("Extended JSON");
    expect(JSON.parse(await field.innerText())).toEqual(doc);
    await field.fill(JSON.stringify({ ...doc, _id: "invalid" }));
    await edit.getByRole("button", { name: "변경 저장" }).click();
    await expect(edit.getByRole("alert")).toContainText(
      "_id는 변경할 수 없습니다.",
    );
    await field.fill(JSON.stringify({ ...doc, status: "paid" }));
    await edit.getByRole("button", { name: "변경 저장" }).click();
    await expect(edit).toBeHidden();
    await workspace
      .getByRole("gridcell", { name: "paid", exact: true })
      .click();
    await workspace.getByRole("button", { name: "선택 항목 삭제" }).click();
    const remove = page.getByRole("dialog", { name: "문서 삭제" });
    await expect(remove.locator("pre")).toContainText(key.orderNo);
    await expect(remove.locator("pre")).toContainText(
      doc.items[0].code.$numberLong,
    );
    await remove.getByRole("button", { name: "문서 삭제" }).click();
    await expect(remove).toBeHidden();
    await expect(count).toHaveText("0행");
  } finally {
    // The selector can only touch our unique record if a UI assertion failed.
    cleanup = await bridge.invoke("run", {
      id: profile.id,
      request: {
        action: "execute",
        database: profile.database,
        confirmed: true,
        query: JSON.stringify({
          delete: "orders",
          deletes: [{ q: key, limit: 1 }],
        }),
      },
    });
  }
  expect(cleanup.affected).toBe(0);
});

test("MongoDB · 조회한 문서의 중첩 경로만 제안하고 Decimal128 매출을 차트로 집계", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const { workspace: w } = await openOrders(page, bridge);
  const calls = [];
  const original = bridge.invoke;
  bridge.invoke = async (command, args) => {
    if (command === "run") calls.push(args.request.action);
    return original(command, args);
  };
  const f = w.getByLabel("필터 조건"),
    list = w.getByRole("listbox", { name: "필터 제안" });
  await f.click();
  await page.keyboard.insertText('{"customer.c');
  await f.press("ControlOrMeta+j");
  await expect(list).toContainText("customer.city");
  await expect(list).not.toContainText("$oid");
  await f.press("Tab");
  await page.keyboard.insertText('"서울","items.s');
  await f.press("ControlOrMeta+j");
  await expect(list).toContainText("items.sku");
  await f.press("Tab");
  await page.keyboard.insertText('"KR-0001"}');
  expect(calls).toEqual([]);
  await f.press("Enter");
  await expect(w.locator(".result-count")).toHaveText("7행");
  expect(calls).toEqual(["browse"]);
  await w.getByRole("button", { name: "콘솔 열기", exact: true }).click();
  const e = w.getByLabel("쿼리 편집기");
  await e.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    '{"aggregate":"orders","pipeline":[{"$group":{"_id":"$customer.c',
  );
  await e.press("ControlOrMeta+j");
  await expect(w.getByRole("listbox", { name: "쿼리 제안" })).toContainText(
    "$customer.city",
  );
  await e.press("Tab");
  await page.keyboard.insertText(
    ',"net":{"$sum":{"$toDecimal":"$total"}},"n":{"$sum":{"$toLong":1}}}}]}',
  );
  await e.press("ControlOrMeta+Enter");
  await expect(w.locator(".result-count")).toHaveText("5행");
  await w.getByRole("button", { name: "차트", exact: true }).click();
  await w.getByLabel("집계").selectOption({ label: "net 합계" });
  await expect(
    w.locator(".bar-line").filter({ hasText: "서울" }),
  ).toContainText("2,845,000");
  await expect(w.locator(".bar-line").last()).toBeInViewport({ ratio: 1 });
  await w.getByLabel("집계").selectOption({ label: "n 합계" });
  await expect(
    w.locator(".bar-line").filter({ hasText: "서울" }),
  ).toContainText("34");
});

test("MongoDB · 첫 문서 저장 후 늦게 도착한 결과가 탐색기 포커스를 뺏지 않는다", async ({
  page,
  bridge,
}) => {
  const { workspace, profile } = await openOrders(page, bridge);
  const key = { _id: "quarry-focus-" + randomBytes(12).toString("hex") };
  await filterBy(workspace, key);
  await expect(workspace.locator(".result-count")).toHaveText("0행");
  const invoke = bridge.invoke;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  let pending = false;
  bridge.invoke = async (cmd, args) => {
    const reply = await invoke(cmd, args);
    if (cmd === "run" && args.request.action === "browse") {
      pending = true;
      await gate;
    }
    return reply;
  };
  try {
    await workspace.getByRole("button", { name: "문서 추가" }).click();
    const create = page.getByRole("dialog", { name: "문서 추가" });
    await create
      .getByLabel("Extended JSON")
      .fill(JSON.stringify({ ...key, status: "sample" }));
    await create.getByRole("button", { name: "문서 추가" }).click();
    await expect.poll(() => pending).toBe(true);
    const search = page.getByRole("combobox", { name: "소스 및 객체 검색" });
    await search.fill("orders");
    release();
    await expect(
      workspace.getByRole("gridcell", { name: "sample" }),
    ).toBeVisible();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("orders");
  } finally {
    release();
    await invoke("run", {
      id: profile.id,
      request: {
        action: "execute",
        database: profile.database,
        confirmed: true,
        query: JSON.stringify({
          delete: "orders",
          deletes: [{ q: key, limit: 1 }],
        }),
      },
    });
  }
});
