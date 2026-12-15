import { test, expect } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });

test("PostgreSQL · 필터를 콘솔로 넘기고 두 번째 문장의 열과 별칭 오류를 따로 교정", async ({
  page,
  bridge,
}) => {
  const profile = (await bridge.invoke("add_demos")).find(
    (p) => p.engine === "postgresql",
  );
  const execute = [];
  const invoke = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (args?.request?.action === "execute") execute.push(args);
    return invoke(cmd, args);
  };
  await page.goto("/");
  const tree = page.locator(".tree");
  const work = page.locator(".workspace:not([hidden])");
  await button(tree, profile.name).click();
  await button(tree, "public.orders").click();
  const filter = work.getByLabel("필터 조건");
  await filter.fill("status ILIKE 'PAID'");
  await filter.press("Enter");
  await expect(work.locator(".result-count")).toHaveText("70행");
  await button(work, "콘솔 열기").click();
  const editor = work.getByLabel("쿼리 편집기");
  await expect(editor).toContainText('"public"."orders"');
  await expect(editor).toContainText("ILIKE");
  await editor.press("ControlOrMeta+Enter");
  await expect(work.locator(".result-count")).toHaveText("70행");

  for (const [invalid, token, replacement] of [
    ["o.statuz", "statuz", "status"],
    ['"o"."statuz"', "statuz", "status"],
    ["nope.status", "nope", "o"],
  ]) {
    const label = "📦배송" + execute.length;
    const sql =
      "SELECT '" +
      label +
      "' AS shop, " +
      invalid +
      " FROM public.orders o WHERE id = 1;";
    await editor.press("ControlOrMeta+a");
    await page.keyboard.insertText("SELECT 0;\n" + sql);
    await editor.press("Alt+Enter");
    await button(work, "쿼리 수정").click();
    await expect
      .poll(() => page.evaluate(() => getSelection().toString()), {
        timeout: 1500,
      })
      .toBe(token);
    await page.keyboard.insertText(replacement);
    await editor.press("Alt+Enter");
    await expect(
      work.getByRole("gridcell", { name: label, exact: true }),
    ).toBeVisible();
    await expect(
      work.getByRole("gridcell", { name: "paid", exact: true }),
    ).toBeVisible();
    expect(execute.at(-1).id).toBe(profile.id);
    expect(execute.at(-1).request.query.trim().replace(/;$/, "")).toBe(
      sql.replace(token, replacement).slice(0, -1),
    );
  }
  expect(execute).toHaveLength(7);
});
