import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, PanelLeft, Plus, Search, Square, X } from "lucide-react";
import logo from "./logo.svg";
import type { Profile, Tab } from "./core";
import { TabIcon } from "./Switcher";
import { IconBtn, Spinner } from "./ui";

export const platform = !isTauri()
  ? "web"
  : navigator.platform.startsWith("Mac")
    ? "macos"
    : navigator.platform.startsWith("Win")
      ? "windows"
      : "other";

function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  const refresh = async () =>
    setMaximized(await getCurrentWindow().isMaximized());
  useEffect(() => {
    void refresh();
    window.addEventListener("resize", refresh);
    return () => window.removeEventListener("resize", refresh);
  }, []);
  return (
    <div className="window-controls" data-tauri-drag-region="false">
      <IconBtn title="최소화" onClick={() => getCurrentWindow().minimize()}>
        <Minus />
      </IconBtn>
      <IconBtn
        title={maximized ? "이전 크기로 복원" : "최대화"}
        onClick={async () => {
          await getCurrentWindow().toggleMaximize();
          await refresh();
        }}
      >
        {maximized ? <Copy /> : <Square />}
      </IconBtn>
      <IconBtn title="닫기" onClick={() => getCurrentWindow().close()}>
        <X />
      </IconBtn>
    </div>
  );
}

export function Titlebar({
  tabs,
  active,
  profile,
  busy,
  dirty,
  select,
  closeTab,
  openConsole,
  toggleSidebar,
  openSwitcher,
}: {
  tabs: Tab[];
  active: string;
  profile: (id: string) => Profile | undefined;
  busy: Record<string, boolean>;
  dirty: Record<string, boolean>;
  select: (tab: Tab) => void;
  closeTab: (tab: Tab) => void;
  openConsole: () => void;
  toggleSidebar: () => void;
  openSwitcher: () => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = strip.current!;
    const current = element.querySelector(".tab.active");
    if (!current) return;
    const reveal = () =>
      current.scrollIntoView({ inline: "nearest", block: "nearest" });
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(element);
    observer.observe(current);
    return () => observer.disconnect();
  }, [active, tabs.length]);

  return (
    <header className="titlebar" data-tauri-drag-region="deep">
      <div className="titlebar-brand">
        <img src={logo} alt="" draggable={false} width="23" height="23" />
        <strong>Quarry</strong>
        <span className="spacer" />
        <IconBtn
          title={
            platform === "windows"
              ? "사이드바 표시 전환 (Ctrl+B)"
              : "사이드바 표시 전환 (⌘B)"
          }
          onClick={toggleSidebar}
        >
          <PanelLeft />
        </IconBtn>
      </div>
      <div
        className="tabstrip"
        ref={strip}
        data-tauri-drag-region="false"
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX))
            e.currentTarget.scrollLeft += e.deltaY;
        }}
      >
        {tabs.map((t) => (
          <div
            className={"tab " + (active === t.uid ? "active" : "")}
            style={
              {
                "--connection-color": profile(t.id)?.color,
              } as React.CSSProperties
            }
            key={t.uid}
            title={profile(t.id)?.name + " / " + t.database + " / " + t.title}
            onMouseDown={(e) => {
              if (e.button === 1) closeTab(t);
            }}
          >
            <button
              aria-label={t.title}
              aria-current={active === t.uid ? "page" : undefined}
              onClick={() => select(t)}
            >
              <TabIcon t={t} p={profile(t.id)} />
              <span className="ell">{t.title}</span>
              {tabs.some((o) => o.uid !== t.uid && o.title === t.title) && (
                <small className="tab-context ell">
                  {profile(t.id)?.name} · {t.database}
                </small>
              )}
              {busy[t.uid] && <Spinner />}
              {dirty[t.uid] && <i title="저장하지 않은 변경" className="dot" />}
            </button>
            <IconBtn title={t.title + " 닫기"} onClick={() => closeTab(t)}>
              <X />
            </IconBtn>
          </div>
        ))}
      </div>
      <IconBtn title="새 콘솔 열기" onClick={openConsole}>
        <Plus />
      </IconBtn>
      <span className="spacer drag-space" />
      <button
        className="plain switch-trigger"
        title={
          platform === "windows"
            ? "탭, 쿼리 및 작업 찾기 (Ctrl+P)"
            : "탭, 쿼리 및 작업 찾기 (⌘P)"
        }
        aria-label="빠른 전환"
        onClick={openSwitcher}
      >
        <Search size={14} />
        빠른 전환 <kbd>{platform === "windows" ? "Ctrl P" : "⌘ P"}</kbd>
      </button>
      {platform === "windows" && <WindowControls />}
    </header>
  );
}
