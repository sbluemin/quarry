import { randomUUID } from "node:crypto";
import { test, expect } from "./ui-fixture.mjs";

for (const name of ["Local Redis", "Local Redis Cluster"]) {
  test(
    name + " · key, TTL, grid edit, console and deletion",
    async ({ page, bridge }) => {
      const profiles = await bridge.invoke("add_demos");
      const { id } = profiles.find((p) => p.name === name);
      // Tag 0 hashes to slot 13907, on a different primary from the seed node.
      const key = "quarry-e2e:{0}:" + randomUUID();
      const run = (request) => bridge.invoke("run", { id, request });
      await page.goto("/");
      const source = page.locator(".source").filter({
        has: page.locator(".source-row .node", {
          hasText: new RegExp("^" + name + "$"),
        }),
      });
      await source.locator(".source-row .node").click();
      const db = source.locator(".branch").first();
      await db.locator(".treeline").first().hover();
      await db.getByRole("button", { name: "키 추가" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("키 이름").fill(key);
      await dialog.getByLabel("유형").selectOption("hash");
      await dialog.getByLabel("필드").fill("상태");
      await dialog.getByLabel("값").fill("준비");
      await dialog
        .getByRole("combobox", { name: /만료 시간/ })
        .selectOption("seconds");
      await dialog.getByLabel("저장 후 만료까지").fill("1200");

      // Only our random key may be cleaned up, even if an assertion fails.
      let removed = false;
      try {
        await dialog.getByRole("button", { name: "키 추가" }).click();
        await expect(dialog).toHaveCount(0);
        const active = page.locator(".workspace:not([hidden])");
        const cell = (name) =>
          active.getByRole("gridcell", { name, exact: true });
        await expect(cell("준비")).toBeVisible();
        await expect(active.getByRole("grid")).toBeFocused();
        await expect(active.locator(".current-cell")).toHaveText("상태");
        await page.keyboard.press("ArrowRight");
        await expect(active.locator(".current-cell")).toHaveText("준비");
        await expect(active.locator(".redismeta")).toContainText(
          /hash.*TTL 1\d{3}초/,
        );

        await db.getByPlaceholder(/SCAN/).fill(key);
        await db.getByRole("button", { name: "키 검색" }).click();
        const leaf = db.locator(".leaf", { hasText: key });
        await expect(leaf).toBeVisible();
        await leaf.click();
        await cell("준비").click();
        await active.getByRole("button", { name: "선택 항목 편집" }).click();
        await expect(dialog.getByLabel("필드")).toHaveValue("상태");
        await dialog.getByLabel("값").fill("배송 중");
        await dialog.getByRole("button", { name: "변경 저장" }).click();
        await expect(cell("배송 중")).toBeVisible();
        await expect(active.locator(".redismeta")).toContainText(
          /TTL 1\d{3}초/,
        );

        await active.getByRole("button", { name: "만료 시간 설정" }).click();
        await dialog
          .getByRole("combobox", { name: /만료 시간/ })
          .selectOption("seconds");
        await dialog.getByLabel("저장 후 만료까지").fill("360");
        await dialog.getByRole("button", { name: "변경 저장" }).click();
        await expect(active.locator(".redismeta")).toContainText(/TTL 3\d\d초/);

        await active.getByRole("button", { name: "콘솔 열기" }).click();
        const editor = active.getByLabel("쿼리 편집기");
        const execute = async (command) => {
          await editor.click();
          await editor.press("ControlOrMeta+a");
          await page.keyboard.insertText(command);
          await active.getByRole("button", { name: /^실행/ }).click();
        };
        await execute('HSET "' + key + '" "상태" "취소 테스트"');
        await expect(dialog.locator("pre")).toContainText("취소 테스트");
        await dialog.getByRole("button", { name: "취소" }).click();
        await execute('HGET "' + key + '" "상태"');
        await expect(cell("배송 중")).toBeVisible();

        await leaf.click();
        await active.getByRole("button", { name: "키 전체 삭제" }).click();
        await expect(dialog).toContainText(key);
        await expect(dialog).toContainText("항목 1개");
        const change = async (field, value) =>
          run({
            action: "update",
            object: key,
            data: { type: "hash", field, value },
            confirmed: true,
          });
        await change("예약", "1");
        await dialog.getByRole("button", { name: "키 삭제" }).click();
        await expect(
          dialog.getByRole("button", { name: "키 삭제" }),
        ).toBeDisabled();
        await expect(dialog.getByRole("alert")).toContainText(
          "삭제하지 않았습니다",
        );
        await page.keyboard.press("Escape");
        await expect(cell("예약")).toBeVisible();
        await active.getByRole("button", { name: "키 전체 삭제" }).click();
        await expect(dialog).toContainText("항목 2개");
        await change("예약", "2");
        await dialog.getByRole("button", { name: "키 삭제" }).click();
        await expect(dialog.getByRole("alert")).toContainText(
          "삭제하지 않았습니다",
        );
        await page.keyboard.press("Escape");
        await expect(cell("2")).toBeVisible();
        await active.getByRole("button", { name: "키 전체 삭제" }).click();
        await dialog.getByRole("button", { name: "키 삭제" }).click();
        await expect(dialog).toHaveCount(0);
        await expect(leaf).toHaveCount(0);
        const reply = await run({ action: "execute", query: "EXISTS " + key });
        expect(reply.rows).toEqual([[0]]);
        removed = true;
      } finally {
        if (!removed)
          await run({ action: "delete", object: key, confirmed: true });
      }
    },
  );
}

for (const engine of ["redis", "redisCluster"]) {
  test(
    engine + " · 저장 직전에 바뀐 해시 값과 TTL을 보호하고 편집한 값 유지",
    async ({ page, bridge }) => {
      const p = (await bridge.invoke("add_demos")).find(
        (v) => v.engine === engine,
      );
      const key = "quarry-conflict:{0}:" + randomUUID();
      const run = (request) =>
        bridge.invoke("run", {
          id: p.id,
          request: { object: key, confirmed: true, ...request },
        });
      const stock = (value) => ({ type: "hash", field: "stock", value });
      await run({ action: "insert", data: { ...stock("10"), ttl: 1200 } });
      try {
        await page.goto("/");
        await page
          .locator(".source-tree")
          .getByRole("button", { name: p.name, exact: true })
          .click();
        const pattern = page.getByPlaceholder(/SCAN/).first();
        await pattern.fill(key);
        await pattern.press("Enter");
        await page.locator(".leaf", { hasText: key }).click();
        const work = page.locator(".workspace:not([hidden])");
        await work.getByRole("gridcell", { name: "10", exact: true }).click();
        await work.getByRole("button", { name: "선택 항목 편집" }).click();
        const form = page.getByRole("dialog");
        await form.getByLabel("값").fill("9");
        await form.getByRole("button", { name: "5분" }).click();
        await run({ action: "update", data: stock("7") });
        await form.getByRole("button", { name: "변경 저장" }).click();
        await expect(form.getByRole("alert")).toContainText("변경");
        await expect(form.getByLabel("값")).toHaveValue("9");
        const current = await run({ action: "browse" });
        expect(current.rows).toEqual([["stock", "7"]]);
        expect(current.documents[0].ttl).toBeGreaterThan(1100);
        const kind = form.locator(".edit-target > code");
        expect((await kind.boundingBox()).height).toBeLessThan(24);
        const apply = form.getByRole("button", { name: "편집에 반영" });
        await expect(apply).toBeDisabled();
        await form.getByRole("button", { name: /내 입력 9/ }).click();
        await apply.click();
        await expect(form.getByLabel("값")).toHaveValue("9");
        await expect(form.getByLabel("저장 후 만료까지")).toHaveValue("300");
        expect((await run({ action: "browse" })).rows).toEqual([
          ["stock", "7"],
        ]);
        // A second change after review must still fail the conditional write.
        await run({ action: "update", data: stock("0") });
        await form.getByRole("button", { name: "변경 저장" }).click();
        await expect(
          form.getByRole("button", { name: /현재 DB 0/ }),
        ).toBeVisible();
        await form.getByRole("button", { name: /내 입력 9/ }).click();
        await apply.click();
        await form.getByRole("button", { name: "변경 저장" }).click();
        await expect(form).toBeHidden();
        const saved = await run({ action: "browse" });
        expect(saved.rows).toEqual([["stock", "9"]]);
        expect(saved.documents[0].ttl).toBeGreaterThan(270);
        expect(saved.documents[0].ttl).toBeLessThanOrEqual(300);
      } finally {
        await run({ action: "delete" });
      }
    },
  );
}

for (const engine of ["redis", "redisCluster"]) {
  test(
    engine + " · 선택한 필드만 삭제하고 변경 중인 값과 마지막 항목을 보호한다",
    async ({ page, bridge }) => {
      const profile = (await bridge.invoke("add_demos")).find(
        (p) => p.engine === engine,
      );
      const key = "quarry-entry:{0}:" + randomUUID();
      const run = (action, data) =>
        bridge.invoke("run", {
          id: profile.id,
          request: { action, confirmed: true, object: key, data },
        });
      const entry = (field, value) => ({ type: "hash", field, value });
      await run("insert", { ...entry("stock", "40"), ttl: 1200 });
      try {
        await run("update", entry("reserved", "8"));
        await page.goto("/");
        await page
          .locator(".source-tree")
          .getByRole("button", { name: profile.name, exact: true })
          .click();
        const pattern = page.getByPlaceholder(/SCAN/).first();
        await pattern.fill(key);
        await pattern.press("Enter");
        await page.locator(".leaf", { hasText: key }).click();
        const w = page.locator(".workspace:not([hidden])"),
          d = page.getByRole("dialog");
        const remove = async (field) => {
          await w
            .getByRole("gridcell", { name: field, exact: true })
            .click({ button: "right" });
          await page.getByRole("menuitem", { name: "이 필드 삭제" }).click();
        };
        const confirm = d.getByRole("button", { name: "필드 삭제" });
        await w.getByRole("button", { name: "요소 추가" }).click();
        await d.getByLabel("필드").fill("stock");
        await d.getByRole("textbox", { name: "값", exact: true }).fill("33");
        await d.getByRole("button", { name: "5분" }).click();
        await d.getByRole("button", { name: "변경 비교" }).click();
        await expect(d.locator(".comparison")).toContainText("없을 때만 추가");
        await d.getByRole("button", { name: "항목 추가" }).click();
        await expect(d.getByRole("alert")).toContainText("이미");
        await expect(d.locator(".conflict-field")).toContainText("40");
        await d.getByRole("button", { name: "수정으로 전환" }).click();
        await expect(d.getByLabel("필드")).toHaveAttribute("readonly", "");
        await expect(
          d.getByRole("textbox", { name: "값", exact: true }),
        ).toBeFocused();
        await expect(
          d.getByRole("textbox", { name: "값", exact: true }),
        ).toHaveValue("33");
        expect((await run("browse")).documents[0].ttl).toBeGreaterThan(1100);
        await page.keyboard.press("Escape");
        await page.getByRole("button", { name: "변경 버리기" }).click();
        await w
          .getByRole("gridcell", { name: "reserved", exact: true })
          .click();
        await w.getByRole("button", { name: "선택한 필드 삭제" }).click();
        await expect(d.locator("pre")).toContainText("reserved");
        await run("update", entry("reserved", "7"));
        await confirm.click();
        await expect(d.getByRole("alert")).toContainText("변경");
        await page.keyboard.press("Escape");
        await expect(
          w.getByRole("gridcell", { name: "7", exact: true }),
        ).toBeVisible();
        await remove("reserved");
        await confirm.click();
        await expect(d).toBeHidden();
        await expect(w.getByRole("gridcell", { name: "stock" })).toBeVisible();
        await expect(w.getByRole("grid")).toBeFocused();
        await expect(w.locator(".current-cell")).toHaveCount(0);
        await page.keyboard.press("ArrowDown");
        await expect(w.locator(".current-cell")).toHaveText("stock");
        await remove("stock");
        await expect(d).toContainText("마지막 항목");
        await expect(confirm).toBeDisabled();
        const after = await run("browse");
        expect(after.rows).toEqual([["stock", "40"]]);
        expect(after.documents[0].ttl).toBeGreaterThan(1100);
      } finally {
        await run("delete");
      }
    },
  );
}

for (const engine of ["redis", "redisCluster"]) {
  test(
    engine +
      " · 만료 시각과 보이지 않는 항목을 대조하고 다른 연결은 새로고침하지 않는다",
    async ({ page, bridge }) => {
      const p = (await bridge.invoke("add_demos")).find(
        (p) => p.engine === engine,
      );
      const key = "quarry-ttl:{0}:" + randomUUID();
      const invoke = bridge.invoke;
      const run = (request) =>
        invoke("run", {
          id: p.id,
          request: { object: key, confirmed: true, database: "0", ...request },
        });
      const query = async (q) =>
        (await run({ action: "execute", query: q })).rows[0][0];
      const browse = async () =>
        (await run({ action: "browse", limit: 25 })).documents[0];
      const calls = [];
      bridge.invoke = (cmd, args) => {
        if (cmd === "run") calls.push([args.id, args.request.action]);
        return invoke(cmd, args);
      };
      await run({
        action: "insert",
        data: { type: "list", value: "first", ttl: 1200 },
      });
      try {
        await query(
          "RPUSH " +
            key +
            " " +
            Array.from({ length: 29 }, (_, i) => "v" + (i + 1)).join(" "),
        );
        await page.setViewportSize({ width: 1024, height: 680 });
        await page.goto("/");
        const btn = (el, name) =>
          el.getByRole("button", { name, exact: typeof name === "string" });
        const w = page.locator(".workspace:not([hidden])"),
          d = page.getByRole("dialog");
        const tree = page.locator(".source-tree");
        await btn(tree, "Local MySQL").click();
        await btn(tree, "orders").click();
        await expect(w.getByRole("gridcell").first()).toBeVisible();
        await btn(tree, p.name).click();
        const pattern = page.getByPlaceholder(/SCAN/).first();
        await pattern.fill(key);
        await pattern.press("Enter");
        await page.locator(".leaf", { hasText: key }).click();
        const first = w.getByRole("gridcell", { name: "first", exact: true });
        await first.click();
        await w
          .getByRole("combobox", { name: "페이지 행 수" })
          .selectOption({ label: "25행씩" });
        await expect(w.locator(".result-count")).toContainText("25행");
        calls.length = 0;
        const setExpiry = (n) => query("EXPIRE " + key + " " + n);
        const apply = async (option) => {
          await btn(d, option).click();
          await btn(d, "편집에 반영").click();
        };
        const save = btn(d, "변경 저장");
        await btn(w, "만료 시간 설정").click();
        await btn(d, "1시간").click();
        await btn(d, "변경 비교").click();
        await setExpiry(600);
        await save.click();
        await expect(d.getByRole("alert")).toContainText("만료 시간");
        expect((await browse()).ttl).toBeLessThanOrEqual(600);
        await apply(/내 입력 3600/);
        await setExpiry(720);
        await save.click();
        await expect(d.getByRole("alert")).toContainText("만료 시간");
        await apply(/내 입력 3600/);
        await save.click();
        await expect(w.locator(".redismeta")).toContainText(
          /TTL (?:3600|3599)초/,
        );
        await expect(w.getByRole("grid")).toBeFocused();
        await first.click();
        await page.keyboard.press("F2");
        await d.getByRole("textbox", { name: /인덱스/ }).fill("corrected");
        await btn(d, "5분").click();
        await setExpiry(2700);
        await save.click();
        await expect(d.getByRole("alert")).toContainText("만료 시간");
        expect(await query("LINDEX " + key + " 0")).toBe("first");
        await apply(/현재 DB /);
        const initial = (await browse()).expiresAt;
        await save.click();
        await expect(
          w.getByRole("gridcell", { name: "corrected" }),
        ).toBeVisible();
        expect((await browse()).expiresAt).toBe(initial);
        await expect(w.getByRole("grid")).toBeFocused();
        await page.keyboard.press("ArrowDown");
        await expect(w.locator(".current-cell")).toHaveText("0");
        // A concurrent value and deadline change are one atomic observation.
        await w.getByRole("gridcell", { name: "corrected" }).click();
        await page.keyboard.press("F2");
        await d.getByRole("textbox", { name: /인덱스/ }).fill("my-draft");
        await btn(d, "5분").click();
        await query("LSET " + key + " 0 external");
        await setExpiry(1800);
        const external = await browse();
        await save.click();
        await expect(d.getByRole("alert")).toContainText("값과 만료 시간");
        await expect(d.locator(".conflict-field")).toHaveCount(2);
        const keepValue = engine === "redisCluster";
        await btn(
          d,
          keepValue ? "현재 DB external" : "내 입력 my-draft",
        ).click();
        await expect(btn(d, "편집에 반영")).toBeDisabled();
        expect(await query("LINDEX " + key + " 0")).toBe("external");
        expect((await browse()).expiresAt).toBe(external.expiresAt);
        await apply(keepValue ? /내 입력 300초/ : /현재 DB \d+초/);
        await save.click();
        await expect(d).toHaveCount(0);
        await expect(w.getByRole("grid")).toBeFocused();
        expect(await query("LINDEX " + key + " 0")).toBe(
          keepValue ? "external" : "my-draft",
        );
        if (keepValue) expect((await browse()).ttl).toBeLessThanOrEqual(300);
        else expect((await browse()).expiresAt).toBe(external.expiresAt);
        await btn(w, "다음 페이지").click();
        await w.getByRole("gridcell", { name: "v29", exact: true }).click();
        await page.keyboard.press("F2");
        await d.getByRole("textbox", { name: /인덱스/ }).fill("discard");
        await btn(d, "5분").click();
        await query("LSET " + key + " 29 changed");
        await setExpiry(975);
        await save.click();
        await expect(d.locator(".conflict-field")).toHaveCount(2);
        await btn(d, "돌아가기").click();
        await btn(d, "취소").click();
        await btn(page, "변경 버리기").click();
        await expect(
          w.getByRole("gridcell", { name: "changed" }),
        ).toBeVisible();
        await expect(w.locator(".current-cell")).toHaveCount(0);
        await expect(
          page.getByText(/수정할 항목을 다시 선택하세요/),
        ).toBeVisible();
        await btn(w, "이전 페이지").click();
        await expect(w.locator(".result-count")).toContainText("25행");
        const whole = btn(w, "키 전체 삭제"),
          confirm = btn(d, "키 삭제");
        await whole.click();
        await expect(d).toContainText("전체 값을 다시 확인");
        await query("LSET " + key + " 29 OTHER");
        await confirm.click();
        await expect(d.getByRole("alert")).toContainText("삭제하지 않았습니다");
        expect(await query("LINDEX " + key + " 29")).toBe("OTHER");
        await btn(d, "닫고 다시 조회").click();
        await whole.click();
        await setExpiry(2400);
        await confirm.click();
        await expect(d.getByRole("alert")).toContainText("만료 시간");
        expect(await query("LLEN " + key)).toBe(30);
        expect(
          calls.filter(
            ([id, action]) =>
              id !== p.id || !["update", "browse", "delete"].includes(action),
          ),
        ).toEqual([]);
      } finally {
        await run({ action: "delete" });
      }
    },
  );
}

for (const engine of ["redis", "redisCluster"]) {
  test(
    engine +
      " · 같은 TTL을 다시 지정하고, 중복된 목록의 위치가 바뀌면 쓰기를 중단",
    async ({ page, bridge }) => {
      const p = (await bridge.invoke("add_demos")).find(
        (p) => p.engine === engine,
      );
      const key = "quarry-list:{0}:" + randomUUID();
      const size = engine === "redisCluster" ? 50 : 33;
      const run = (request) =>
        bridge.invoke("run", {
          id: p.id,
          request: { object: key, database: "0", confirmed: true, ...request },
        });
      const query = async (query) =>
        (await run({ action: "execute", query })).rows;
      const browse = async () =>
        (await run({ action: "browse", limit: 25 })).documents[0];
      const btn = (el, name) =>
        el.getByRole("button", { name, exact: typeof name === "string" });
      const w = page.locator(".workspace:not([hidden])"),
        d = page.getByRole("dialog");
      await run({
        action: "insert",
        data: { type: "list", value: "v0", ttl: 600 },
      });
      try {
        await query(
          "RPUSH " +
            key +
            " " +
            Array.from({ length: size - 6 }, (_, i) => "v" + (i + 1)).join(
              " ",
            ) +
            " ready done done pending pending",
        );
        await page.setViewportSize(
          size === 50
            ? { width: 1300, height: 800 }
            : { width: 1024, height: 680 },
        );
        await page.goto("/");
        await btn(page.locator(".source-tree"), p.name).click();
        const pattern = page.getByPlaceholder(/SCAN/).first();
        await pattern.fill(key);
        await pattern.press("Enter");
        await page.locator(".leaf", { hasText: key }).click();
        const ttl = btn(w, "만료 시간 설정"),
          save = btn(d, "변경 저장");
        await ttl.click();
        await btn(d, "5분").click();
        await save.click();
        await expect(w.locator(".redismeta")).toContainText(
          /TTL (?:300|299)초/,
        );
        const before = (await browse()).expiresAt;
        await ttl.click();
        await expect(save).toBeDisabled();
        await btn(d, "5분").click();
        await expect(save).toBeEnabled();
        await btn(d, "변경 비교").click();
        await expect(d.locator(".comparison")).toContainText("300초");
        await save.click();
        await expect(d).toHaveCount(0);
        expect((await browse()).expiresAt).toBeGreaterThan(before);
        await w
          .getByRole("combobox", { name: "페이지 행 수" })
          .selectOption({ label: "25행씩" });
        await expect(w.locator(".result-count")).toHaveText("25행");
        await btn(w, "다음 페이지").click();
        await expect(
          w.getByRole("gridcell", { name: "v25", exact: true }),
        ).toBeVisible();
        await w
          .getByRole("grid")
          .evaluate((e) => (e.scrollTop = e.scrollHeight));
        const item = w
          .getByRole("gridcell", { name: "pending", exact: true })
          .last();
        const center = () =>
          item.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const x = r.x + r.width / 2,
              y = r.y + r.height / 2;
            return el.contains(document.elementFromPoint(x, y))
              ? { x, y }
              : null;
          });
        await expect.poll(center).not.toBeNull();
        const point = await center();
        const editLast = async () => {
          await page.mouse.click(point.x, point.y);
          await page.keyboard.press("F2");
          await d
            .getByRole("textbox", {
              name: "값 · 인덱스 " + (size - 1),
              exact: true,
            })
            .fill("processed");
        };
        await editLast();
        await btn(d, "1시간").click();
        await btn(d, "변경 비교").click();
        await query("EXPIRE " + key + " 720");
        const changed = (await browse()).expiresAt;
        if (engine === "redis") {
          await save.click();
          await btn(d, /현재 DB /).click();
          await btn(d, "편집에 반영").click();
        }
        await query("LPUSH " + key + " inserted");
        await query("RPOP " + key);
        const tail = () => query("LRANGE " + key + " -4 -1");
        const original = await tail();
        expect(original).toEqual([["ready"], ["done"], ["done"], ["pending"]]);
        await save.click();
        await expect(d.getByRole("alert")).toContainText("목록 길이");
        const draft = d.getByRole("textbox", { name: /내 입력/ });
        await expect(draft).toBeFocused();
        await expect(draft).toHaveValue("processed");
        expect(
          await draft.evaluate((e) => [
            e.readOnly,
            e.selectionStart,
            e.selectionEnd,
          ]),
        ).toEqual([true, 0, 9]);
        await draft.press("Control+Enter");
        await expect(save).toBeDisabled();
        await btn(d, "닫고 다시 조회").click();
        await expect(btn(page, "변경 버리기")).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(draft).toBeFocused();
        expect(
          await draft.evaluate((e) =>
            e.value.slice(e.selectionStart, e.selectionEnd),
          ),
        ).toBe("processed");
        await btn(d, "닫고 다시 조회").click();
        await btn(page, "변경 버리기").click();
        const notice = w
          .locator(".redismeta")
          .getByText(/수정할 항목을 다시 선택하세요/);
        await expect(notice).toBeVisible();
        await expect(w.locator(".current-cell")).toHaveCount(0);
        expect(await center()).toEqual(point);
        await editLast();
        await expect(notice).toBeHidden();
        expect(await tail()).toEqual(original);
        expect((await browse()).expiresAt).toBe(changed);
        await save.click();
        await expect(
          w.getByRole("gridcell", { name: "processed" }),
        ).toBeVisible();
        expect(await tail()).toEqual([...original.slice(0, -1), ["processed"]]);
        expect((await browse()).expiresAt).toBe(changed);
      } finally {
        await run({ action: "delete" });
      }
    },
  );
}

test("Redis Cluster · 같은 멤버를 추가해도 확인 없이 점수나 TTL을 바꾸지 않는다", async ({
  page,
  bridge,
}) => {
  const p = (await bridge.invoke("add_demos")).find(
    (p) => p.engine === "redisCluster",
  );
  const key = "quarry-score:{0}:" + randomUUID();
  const run = (action, data) =>
    bridge.invoke("run", {
      id: p.id,
      request: { action, object: key, data, confirmed: true },
    });
  const score = (n) => ({ type: "zset", value: "SKU", score: n });
  await run("insert", { ...score(921), ttl: 1200 });
  try {
    await page.goto("/");
    await page
      .locator(".source-tree")
      .getByRole("button", { name: p.name, exact: true })
      .click();
    const pattern = page.getByPlaceholder(/SCAN/).first();
    await pattern.fill(key);
    await pattern.press("Enter");
    await page.locator(".leaf", { hasText: key }).click();
    const w = page.locator(".workspace:not([hidden])"),
      d = page.getByRole("dialog");
    const click = (name) =>
      d.getByRole("button", { name, exact: typeof name === "string" }).click();
    await w.getByRole("button", { name: "요소 추가" }).click();
    await d.getByLabel("멤버").fill("SKU");
    await d.getByLabel("점수").fill("983");
    await click("5분");
    await click("항목 추가");
    await expect(d.getByRole("alert")).toContainText("같은 멤버");
    await click("수정으로 전환");
    await expect(d.getByLabel("점수")).toBeFocused();
    await expect(d.getByLabel("점수")).toHaveValue("983");
    expect((await run("browse")).rows).toEqual([["SKU", "921"]]);
    await run("update", score(950));
    await click("변경 저장");
    await expect(d.getByRole("button", { name: /현재 DB 950/ })).toBeVisible();
    expect((await run("browse")).documents[0].ttl).toBeGreaterThan(1100);
    await click(/내 입력 983/);
    await click("편집에 반영");
    await click("변경 저장");
    await expect(d).toBeHidden();
    const result = await run("browse");
    expect(result.rows).toEqual([["SKU", "983"]]);
    expect(result.documents[0].ttl).toBeGreaterThan(270);
    expect(result.documents[0].ttl).toBeLessThanOrEqual(300);
  } finally {
    await run("delete");
  }
});

test("Redis · 새 Set으로 포커스를 넘기고 중복 멤버를 바로 고쳐 입력", async ({
  page,
  bridge,
}) => {
  const p = (await bridge.invoke("add_demos")).find(
    (p) => p.engine === "redis",
  );
  const key = "quarry-set-focus:{0}:" + randomUUID();
  const run = (action) =>
    bridge.invoke("run", {
      id: p.id,
      request: { database: "0", object: key, confirmed: true, action },
    });
  const btn = (root, name) => root.getByRole("button", { name, exact: true });
  await page.goto("/");
  const tree = page.locator(".source-tree");
  await btn(tree, p.name).click();
  const db = tree.locator(".branch").first();
  await db.locator(".node").hover();
  await btn(db, "키 추가").click();
  const d = page.getByRole("dialog");
  await d.getByLabel("키 이름").fill(key);
  await d.getByLabel("유형").selectOption("set");
  const member = d.getByLabel("멤버");
  await member.fill("first");
  await btn(d, "1시간").click();
  await btn(d, "변경 비교").click();
  try {
    await btn(d, "키 추가").click();
    const grid = page.locator(".workspace:not([hidden]) .grid");
    await expect(grid).toBeFocused();
    await expect(grid.locator(".current-cell")).toHaveText("first");
    const expires = (await run("browse")).documents[0].expiresAt;
    await btn(page, "요소 추가").click();
    await member.fill("first");
    await btn(d, "5분").click();
    await btn(d, "변경 비교").click();
    await btn(d, "항목 추가").click();
    await expect(d.getByRole("alert")).toContainText("이미 있는 멤버");
    await expect(member).toBeFocused();
    expect((await run("browse")).documents[0].expiresAt).toBe(expires);
    await page.keyboard.insertText("second");
    await expect(member).toHaveValue("second");
    await expect(d.getByRole("alert")).toHaveCount(0);
    await btn(d, "항목 추가").click();
    await expect(grid.getByRole("gridcell", { name: "second" })).toBeVisible();
    const contents = await run("browse");
    expect(contents.rows.flat().sort()).toEqual(["first", "second"]);
    expect(contents.documents[0].ttl).toBeLessThanOrEqual(300);
  } finally {
    await run("delete");
  }
});
