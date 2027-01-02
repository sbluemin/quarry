import { test, expect } from "./ui-fixture.mjs";

// Replace only the local channel. The app still uses the ordinary Rust bridge,
// saved demo profiles and real DB drivers for every database request.
async function setup(page, bridge) {
  await bridge.invoke("add_demos");
  await page.goto("/");
  await page.evaluate(() => {
    const api = window.__TAURI_INTERNALS__,
      original = api.invoke;
    api.transformCallback = () => 1;
    window.calls = [];
    api.invoke = async (command, args) => {
      if (command === "window_control") {
        window.use = (steps, tab) =>
          new Promise((resolve) => {
            window.reply = resolve;
            args.events.onmessage({ steps, id: crypto.randomUUID(), tab });
          });
        return;
      }
      if (command === "window_reply") return window.reply(args.result);
      if (command === "run") window.calls.push(args);
      return original(command, args);
    };
  });
  await page.getByRole("button", { name: "MCP 연결 가이드" }).click();
  const toggle = page.getByRole("switch", { name: /창 제어/ });
  await toggle.check();
  await page.keyboard.press("Escape");
  return (steps, tab) =>
    page.evaluate(([steps, tab]) => window.use(steps, tab), [steps, tab]);
}
test("quarry_use · one browse, exact tab, selection, drafts, export", async ({
  page,
  bridge,
  readClipboard,
}) => {
  const use = await setup(page, bridge);
  expect(
    await use([
      ["open", "demo-13306", "orders"],
      ["filter", false],
    ]),
  ).toMatchObject({ step: 2, error: "Invalid step" });
  const first = await use([
    ["open", "Local MySQL", "orders"],
    ["filter", "status = 'paid'"],
    ["sort", "total_krw", "desc"],
    ["focus", "grid"],
  ]);
  expect(first).toMatchObject({
    done: 4,
    connection: "demo-13306",
    cell: [1, 1],
  });
  expect(
    await page.evaluate(() =>
      window.calls.filter((a) => a.request.action === "browse"),
    ),
  ).toHaveLength(1);
  expect(
    await use([["select", 1, 2], ["inspect"], ["copy"]], first.tab),
  ).toMatchObject({ inspect: true });
  expect(await readClipboard()).toMatch(/^Q-/);
  const second = await use([
    ["open", "Local MariaDB", "orders"],
    ["page", "next"],
  ]);
  expect(second).toMatchObject({ connection: "demo-13307", offset: 100 });
  expect(await use([["close"]], first.tab)).toMatchObject({
    step: 1,
    error: "Active tab changed",
  });
  expect(await use([["switch", first.tab], ["selection"]])).toMatchObject({
    connection: first.connection,
    cell: [1, 2],
    inspect: true,
  });
  expect(await use([["find", "paid"], ["chart"]])).toMatchObject({
    view: "chart",
  });
  await use([["focus", "grid"]]);
  await page.locator(".workspace:not([hidden]) .filter .cm-content").click();
  await page.keyboard.type("draft");
  expect(await use([["close"]])).toMatchObject({ step: 1 });
  expect(await use([["filter", ""]])).toMatchObject({ step: 1 });
  await page.keyboard.press("Escape");
  expect(await use([["export"]])).toMatchObject({ done: 1 });
  await expect(page.locator("dialog[open]")).toBeVisible();
});
test("quarry_use · console confirmation, protected draft and interruption", async ({
  page,
  bridge,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const use = await setup(page, bridge);
  const consoleStep = ["console", "demo-13306"];
  const action = await use([
    consoleStep,
    ["edit", "UPDATE orders SET status='paid' WHERE 1=0"],
    ["run"],
    ["close"],
  ]);
  expect(action).toMatchObject({
    step: 3,
    error: "User confirmation required",
  });
  await expect(page.locator("dialog[open]")).toBeVisible();
  expect(await use([["run"]])).toMatchObject({ step: 1 });
  await page.keyboard.press("Escape");
  expect(await use([["edit", "SELECT 1"]])).toMatchObject({ step: 1 });
  expect(await use([["close"]])).toMatchObject({ step: 1 });
  const task = use([
    consoleStep,
    ["edit", "SELECT SLEEP(3)"],
    ["run"],
    ["open", "demo-13306", "orders"],
  ]);
  await expect(page.locator(".workspace:not([hidden]) .stop")).toBeVisible();
  await expect(page.locator(".control-frame")).toContainText("AI 제어 중");
  await page.keyboard.press("Escape");
  expect(await task).toMatchObject({ step: 3, error: "Interrupted" });
  await expect(page.locator(".control-frame")).toContainText("중단");
  await expect(page.locator(".tabstrip .tab")).toHaveCount(2);
});
