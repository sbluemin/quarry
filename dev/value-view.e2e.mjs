import { test, expect } from "./ui-fixture.mjs";

const payload =
  '{"sku":"Kr-012","other":"KR-012","amount":1.2300,"id":9007199254740993}';
const button = (root, name) => root.getByRole("button", { name, exact: true });
for (const dark of [false, true])
  test("필드와 JSON · " + (dark ? "dark" : "light"), async ({ page }) => {
    if (!dark) await page.setViewportSize({ width: 1024, height: 680 });
    const shot = async (name) =>
      process.env.QUARRY_SNAPSHOTS &&
      page.screenshot({
        path: `target/value5313/after-${dark ? "dark" : "light"}-${name}.png`,
      });
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (text) => {
            window.copied = text;
          },
        },
      }),
    );
    await page.goto("/");
    if (dark) await button(page, "다크 테마로 전환").click();
    await page.getByText("로컬 Docker 데모 열기").click();
    const work = page.locator(".workspace:not([hidden])");
    await expect(work.getByRole("gridcell", { name: "Q-10001" })).toBeVisible();
    await button(work, "콘솔 열기").click();
    const editor = work.getByLabel("쿼리 편집기");
    await editor.press("ControlOrMeta+a");
    await page.keyboard.insertText(
      `SELECT order_no, '${payload}' AS payload, IF(id=3, CONCAT(REPEAT('배송 확인 ',600),'마지막 배송지'), '배송 준비') AS note FROM orders ORDER BY id LIMIT 3`,
    );
    await editor.press("ControlOrMeta+Enter");
    await expect(work.locator(".result-count")).toHaveText("3행");
    await work.getByRole("gridcell").first().dblclick();
    await button(work, "payload 전체 보기").click();
    const full = page.locator(".full-value"),
      pre = full.locator("pre");
    await button(full, "JSON 정렬").click();
    await pre.evaluate((el) => {
      const node = el.querySelector(".query-string").firstChild;
      window.getSelection().setBaseAndExtent(node, 1, node, 7);
    });
    await page.keyboard.press("ControlOrMeta+f");
    const input = full.getByRole("textbox");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("Kr-012");
    await expect(full.getByRole("status")).toHaveText("1 / 2");
    await shot("selection");
    await page.keyboard.type("KR");
    await expect(input).toHaveValue("KR");
    await input.fill("Kr-012");
    await button(full, "대소문자 구분").click();
    await expect(input).toBeFocused();
    await expect(full.getByRole("status")).toHaveText("1 / 1");
    await expect(full.locator("mark")).toHaveText("Kr-012");
    await shot("case");
    await button(full, "정렬본 복사").click();
    const copied = () => page.evaluate(() => window.copied);
    await expect.poll(copied).toBe(await pre.textContent());
    expect(await copied()).toContain("1.2300");
    expect(await copied()).toContain("9007199254740993");
    await shot("copy");
    await button(full, "원문 복사").click();
    await expect.poll(copied).toBe(payload);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await button(work, "상세 닫기").click();
    await button(work, "JSON").click();
    const json = work.locator(".jsonview");
    await expect(json.locator(".json-entry")).toHaveCount(3);
    const current = json.locator('[aria-current="true"]');
    await expect(current).toHaveAttribute("data-number", "1");
    const body = json.locator("pre");
    const records = JSON.parse(await body.textContent());
    expect(records).toHaveLength(3);
    await shot("rows");
    await json.locator("pre").press("Alt+ArrowDown");
    await expect(current).toHaveAttribute("data-number", "2");
    await expect(body).toBeFocused();
    await shot("next");
    await button(json, "2행 복사").click();
    await expect.poll(copied).toBe(JSON.stringify(records[1], null, 2));
    await body.press("Alt+ArrowUp");
    await body.press("Alt+ArrowUp");
    await expect(current).toHaveAttribute("data-number", "1");
    await page.keyboard.press("ControlOrMeta+f");
    await work.getByRole("search").getByRole("textbox").fill("마지막 배송지");
    await expect(json.locator("mark")).toBeInViewport();
    await json.evaluate((el) => (el.scrollTop = 0));
    await button(json, "3행").click();
    await expect(json.locator("mark")).toBeInViewport();
    await shot("return");
    await body.press("Alt+ArrowUp");
    await expect(current).toHaveAttribute("data-number", "3");
  });
