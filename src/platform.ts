import { isTauri } from "@tauri-apps/api/core";

export const platform = !isTauri()
  ? "web"
  : navigator.platform.startsWith("Mac")
    ? "macos"
    : navigator.platform.startsWith("Win")
      ? "windows"
      : "other";

export const credentialStore =
  platform === "windows" ? "Windows 자격 증명 관리자" : "macOS 키체인";

// Keep the same key labels in tooltips, the command palette and the guide.
export function shortcut(label: string): string {
  if (platform !== "windows") return label;
  return label
    .replace(/⇧\s*⌘\s*/g, "Ctrl+Shift+")
    .replace(/⌘\s*/g, "Ctrl+")
    .replaceAll("⇧", "Shift+")
    .replaceAll("⌥", "Alt+")
    .replaceAll("↵", "Enter");
}
