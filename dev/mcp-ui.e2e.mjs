import { test, expect } from "./ui-fixture.mjs";

const name = "MCP 연결 가이드";
const tab = (dialog, client) =>
  dialog.getByRole("tab", {
    name: { codex: "Codex", vscode: "VS Code", json: "기타 (JSON)" }[client],
    exact: true,
  });
const button = (dialog, name) =>
  dialog.getByRole("button", { name, exact: true });
test("MCP setup copies the selected client configuration", async ({
  page,
  bridge,
}) => {
  const server = await bridge.invoke("mcp_config");
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async (text) => {
      window.copied = text;
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name }).click();
  const dialog = page.getByRole("dialog", { name });
  await expect(tab(dialog, "codex")).toBeFocused();
  if (process.env.QUARRY_SNAPSHOTS) {
    await page.evaluate(() => document.fonts.ready);
    await dialog.locator("pre").waitFor();
    await page.screenshot({
      path: "/tmp/quarry-mcp-light.png",
      animations: "disabled",
    });
  }
  for (const client of ["codex", "json", "vscode"]) {
    await tab(dialog, client).click();
    await dialog.getByRole("button", { name: "설정 복사" }).click();
    await expect(dialog.getByRole("button", { name: "복사됨" })).toBeVisible();
    const text = await page.evaluate(() => window.copied);
    expect(text).toBe(await dialog.locator("pre").textContent());
    if (client === "codex")
      expect(text).toBe(`[mcp_servers.quarry]
command = ${JSON.stringify(server.command)}
args = ["--mcp"]`);
    else
      expect(JSON.parse(text)).toEqual(
        client === "json"
          ? { mcpServers: { quarry: server } }
          : { servers: { quarry: { type: "stdio", ...server } } },
      );
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name })).toBeFocused();
  await page.getByRole("button", { name: "다크 테마로 전환" }).click();
  await page.getByRole("button", { name }).click();
  await expect(dialog.locator("pre")).toContainText("--mcp");
  if (process.env.QUARRY_SNAPSHOTS) {
    await page.screenshot({
      path: "/tmp/quarry-mcp-dark.png",
      animations: "disabled",
    });
  }
});

test("Windows MCP settings escape paths and offer the Windows copy shortcut", async ({
  page,
}) => {
  const server = {
    command: String.raw`C:\Users\개발 계정\AppData\Local\Quarry\dbtool.exe`,
    args: ["--mcp"],
  };
  await page.addInitScript((server) => {
    window.isTauri = true;
    Object.defineProperty(navigator, "platform", { value: "Win32" });
    navigator.clipboard.writeText = async () => {
      throw new Error("blocked");
    };
    document.addEventListener(
      "readystatechange",
      () => {
        const api = window.__TAURI_INTERNALS__;
        const invoke = api.invoke;
        api.metadata = { currentWindow: { label: "main" } };
        api.invoke = async (cmd, args) => {
          if (cmd === "mcp_config") return server;
          if (cmd === "plugin:window|is_maximized") return false;
          if (cmd === "set_unsaved") return;
          return invoke(cmd, args);
        };
      },
      { once: true },
    );
  }, server);
  await page.goto("/");
  await page.getByRole("button", { name }).click();
  const dialog = page.getByRole("dialog", { name });
  await expect(dialog.locator("code")).toHaveText(
    String.raw`%USERPROFILE%\.codex\config.toml`,
  );
  await dialog.getByRole("button", { name: "설정 복사" }).click();
  await expect(dialog.getByRole("status")).toContainText("Ctrl+C");
  expect(await page.evaluate(() => window.getSelection().toString())).toBe(
    String.raw`[mcp_servers.quarry]
command = "C:\\Users\\개발 계정\\AppData\\Local\\Quarry\\dbtool.exe"
args = ["--mcp"]`,
  );
  await tab(dialog, "json").click();
  expect(JSON.parse(await dialog.locator("pre").textContent())).toEqual({
    mcpServers: { quarry: server },
  });
  await tab(dialog, "vscode").click();
  await expect(dialog.locator("code")).toHaveText(String.raw`.vscode\mcp.json`);
  expect(JSON.parse(await dialog.locator("pre").textContent())).toEqual({
    servers: { quarry: { type: "stdio", ...server } },
  });
});

test("MCP setup opens from settings and quick switch, with manual copy fallback", async ({
  page,
}) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async () => {
      throw new Error("blocked");
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "환경 설정" }).click();
  const settings = page.getByRole("dialog", { name: "환경 설정" });
  await settings.getByRole("button", { name }).click();
  const dialog = page.getByRole("dialog", { name });
  await dialog.getByRole("button", { name: "설정 복사" }).click();
  await expect(dialog.getByRole("status")).toContainText("⌘C");
  expect(await page.evaluate(() => window.getSelection().toString())).toBe(
    await dialog.locator("pre").textContent(),
  );
  await page.keyboard.press("Escape");
  await expect(settings).toBeVisible();
  await expect(settings.getByRole("button", { name })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button(page, "환경 설정")).toBeFocused();
  await page.keyboard.press("Control+p");
  await page
    .getByRole("combobox", { name: "탭, 쿼리 및 작업 찾기" })
    .fill("mcp");
  await page.keyboard.press("Enter");
  await expect(tab(dialog, "codex")).toBeFocused();
});

test("MCP · 도구 전환과 경로·질문 복사, 기존 서버를 보존하는 JSON 조각", async ({
  page,
  bridge,
}) => {
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async (text) => {
      window.copied = text;
    };
  });
  await page.goto("/");
  await button(page, name).click();
  const dialog = page.getByRole("dialog", { name });
  const copied = () => page.evaluate(() => window.copied);
  await button(dialog, "파일 경로 복사").click();
  expect(await copied()).toBe("~/.codex/config.toml");
  await button(dialog, "질문 복사").click();
  expect(await copied()).toBe(
    await dialog.locator(".mcp-question span").textContent(),
  );
  await expect(dialog.getByRole("status")).toContainText("질문");
  await tab(dialog, "codex").press("ArrowLeft");
  await dialog.getByRole("tab", { name: "다른 기기" }).press("ArrowLeft");
  await expect(tab(dialog, "json")).toBeFocused();
  await expect(dialog.getByRole("status")).toHaveText("");
  await expect(button(dialog, "파일 경로 복사")).toHaveCount(0);
  const server = await bridge.invoke("mcp_config");
  for (const [client, key] of [
    ["json", "mcpServers"],
    ["vscode", "servers"],
  ]) {
    await expect(tab(dialog, client)).toHaveAttribute("aria-selected", "true");
    const box = dialog.getByRole("checkbox");
    await expect(box).not.toBeChecked();
    await box.check();
    await expect(dialog.locator("h3").first()).toContainText(key);
    await button(dialog, "설정 복사").click();
    const fragment = await copied();
    expect(fragment).toBe(await dialog.locator("pre").textContent());
    expect(JSON.parse(`{"other":{"command":"keep"},${fragment}}`)).toEqual({
      other: { command: "keep" },
      quarry: client === "json" ? server : { type: "stdio", ...server },
    });
    await box.uncheck();
    await expect(button(dialog, "설정 복사")).toBeVisible();
    expect(
      Object.keys(JSON.parse(await dialog.locator("pre").textContent())),
    ).toEqual([key]);
    await tab(dialog, client).press("ArrowLeft");
  }
  await expect(tab(dialog, "codex")).toBeFocused();
  await expect(dialog.getByRole("checkbox")).toHaveCount(0);
});

test("MCP · 두 테마에서 구문 강조와 실제 macOS 경로의 줄바꿈, 작은 창 크기 검증", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const invoke = bridge.invoke;
  const command =
    "/Users/dev-user/Applications/Quarry.app/Contents/MacOS/dbtool";
  bridge.invoke = (cmd, args) =>
    cmd === "mcp_config" ? { command, args: ["--mcp"] } : invoke(cmd, args);
  await page.goto("/");
  const dialog = page.getByRole("dialog", { name });
  const colors = [];
  for (const theme of ["light", "dark"]) {
    if (theme === "dark") await button(page, "다크 테마로 전환").click();
    await button(page, name).click();
    await dialog.locator("pre").waitFor();
    await page.evaluate(() => document.fonts.ready);
    await dialog.evaluate((el) =>
      Promise.all(el.getAnimations().map((animation) => animation.finished)),
    );
    const top = (await tab(dialog, "codex").boundingBox()).y;
    for (const client of ["codex", "vscode", "json"]) {
      await tab(dialog, client).click();
      await expect(
        dialog.locator(".mcp-string").filter({ hasText: command }),
      ).toHaveText(JSON.stringify(command));
      const layout = await dialog.evaluate((el) => {
        const pre = el.querySelector("pre"),
          body = el.querySelector(".modalbody");
        const palette = ["key", "section", "string"].map(
          (k) => getComputedStyle(pre.querySelector(".mcp-" + k)).color,
        );
        return {
          palette,
          whiteSpace: getComputedStyle(pre).whiteSpace,
          overflow: Math.max(
            pre.scrollWidth - pre.clientWidth,
            body.scrollHeight - body.clientHeight,
            body.scrollWidth - body.clientWidth,
          ),
        };
      });
      expect(new Set(layout.palette).size).toBe(3);
      expect(layout.whiteSpace).toBe("pre");
      expect(layout.overflow).toBeLessThanOrEqual(1);
      expect((await tab(dialog, client).boundingBox()).y).toBeCloseTo(top, 0);
      if (client === "codex") colors.push(layout.palette);
      if (
        process.env.QUARRY_SNAPSHOTS &&
        ((theme === "dark" && client === "codex") ||
          (theme === "light" && client === "vscode"))
      ) {
        await page.mouse.move(1, 1);
        await dialog.screenshot({
          path: "/tmp/quarry-guide-" + theme + ".png",
          animations: "disabled",
        });
      }
    }
    await page.keyboard.press("Escape");
  }
  expect(colors[0]).not.toEqual(colors[1]);
});

test("MCP · 경로 조회 실패 후 재시도, 긴 경로와 특수 문자 수동 복사", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const invoke = bridge.invoke;
  let attempts = 0;
  const command =
    '/Users/개발 "한글" & <quarry>/' + "long.folder/".repeat(12) + "dbtool";
  bridge.invoke = async (cmd, args) => {
    if (cmd !== "mcp_config") return invoke(cmd, args);
    if (++attempts === 1) throw new Error("실행 경로를 확인하세요.");
    return { command, args: ["--mcp"] };
  };
  await page.addInitScript(() => {
    navigator.clipboard.writeText = async () => {
      throw new Error("blocked");
    };
  });
  await page.goto("/");
  await button(page, name).click();
  const dialog = page.getByRole("dialog", { name });
  await expect(dialog.getByRole("alert")).toContainText("실행 경로");
  await button(dialog, "다시 시도").click();
  const pre = dialog.locator("pre");
  await expect(pre).toContainText(JSON.stringify(command));
  expect(await pre.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
    true,
  );
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  expect(await pre.locator("quarry").count()).toBe(0);
  for (const [label, selector] of [
    ["설정 복사", "pre"],
    ["파일 경로 복사", "code"],
    ["질문 복사", ".mcp-question span"],
  ]) {
    await button(dialog, label).click();
    await expect(dialog.getByRole("status")).toContainText("⌘C");
    expect(await page.evaluate(() => window.getSelection().toString())).toBe(
      await dialog.locator(selector).textContent(),
    );
  }
  await tab(dialog, "vscode").click();
  expect(JSON.parse(await pre.textContent()).servers.quarry.command).toBe(
    command,
  );
});

test("MCP · 다른 기기의 네트워크 선택, 신뢰 설정, 다시 열기와 중지", async ({
  page,
  bridge,
}) => {
  const original = bridge.invoke;
  const networks = [
    { name: "Wi-Fi", ip: "192.168.8.131", prefix: 26, index: 4 },
    { name: "Ethernet", ip: "10.11.12.13", prefix: 24, index: 6 },
  ];
  let active = null;
  bridge.invoke = async (cmd, args) => {
    if (cmd === "lan_status") return active;
    if (cmd === "lan_networks") return networks;
    if (cmd === "lan_start") {
      expect(args.network).toEqual(networks[0]);
      active = {
        network: args.network,
        url: "https://192.168.8.131:54231/mcp",
        pem: "fixture certificate",
      };
      return active;
    }
    if (cmd === "lan_token") return "fixture secret";
    if (cmd === "lan_stop") {
      active = null;
      return null;
    }
    return original(cmd, args);
  };
  await page.addInitScript(() => {
    navigator.clipboard.write = async ([item]) => {
      window.copied = await (await item.getType("text/plain")).text();
    };
    navigator.clipboard.writeText = async (value) => {
      window.copied = value;
    };
  });
  await page.goto("/");
  const dialog = page.getByRole("dialog", { name });
  for (const theme of ["light", "dark"]) {
    await page.setViewportSize(
      theme === "light"
        ? { width: 1024, height: 680 }
        : { width: 1480, height: 940 },
    );
    if (theme === "dark") await button(page, "다크 테마로 전환").click();
    await button(page, name).click();
    await dialog.getByRole("tab", { name: "다른 기기" }).click();
    await expect(button(dialog, "켜기")).toBeDisabled();
    await dialog.getByRole("combobox").selectOption("0");
    await button(dialog, "켜기").click();
    await expect(dialog).toContainText("연결 대기 중");
    await page.keyboard.press("Escape");
    await button(page, name).click();
    await dialog.getByRole("tab", { name: "다른 기기 · 켜짐" }).click();
    await expect(dialog).toContainText(active.url);
    await page.evaluate(() => document.fonts.ready);
    await page.mouse.move(1, 1);
    if (process.env.QUARRY_SNAPSHOTS)
      await dialog.screenshot({
        path: "src-tauri/target/lan-" + theme + ".png",
        animations: "disabled",
      });
    for (const [item, value] of [
      ["인증서", active.pem],
      ["주소", active.url],
      ["예제", active.url],
      ["토큰", "fixture secret"],
    ]) {
      await button(dialog, item + " 복사").click();
      await expect(dialog.getByRole("status")).toContainText(item + " 복사됨");
      expect(await page.evaluate(() => window.copied)).toContain(value);
      await expect(dialog).not.toContainText("fixture secret");
    }
    expect(
      await dialog
        .locator(".modalbody")
        .evaluate((el) =>
          Math.max(
            el.scrollHeight - el.clientHeight,
            el.scrollWidth - el.clientWidth,
          ),
        ),
    ).toBeLessThanOrEqual(1);
    await button(dialog, "끄기").click();
    await expect(dialog).toContainText("꺼짐");
    await page.keyboard.press("Escape");
  }
});
