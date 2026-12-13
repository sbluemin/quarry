import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { platform, shortcut } from "./platform";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Copy,
  Minus,
  PanelLeft,
  Pin,
  Plus,
  Search,
  Square,
  X,
} from "lucide-react";
import { TabMenu, type TabActions, type MenuAnchor } from "./TabMenu";
import { closableTabs } from "./tabActions";
import logo from "./logo.svg";
import type { Profile, Tab } from "./core";
import { TabIcon } from "./Switcher";
import { IconBtn, Spinner } from "./ui";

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
  actions,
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
  actions: TabActions;
  openConsole: (tab?: Tab) => void;
  toggleSidebar: () => void;
  openSwitcher: () => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<MenuAnchor>();
  const dismiss = useCallback(() => setAnchor(undefined), []);
  const target = tabs.find((item) => item.uid === anchor?.uid);
  const drag = useRef<{
    start: number;
    position: number;
    moving: boolean;
  } | null>(null);
  function showMenu(t: Tab, trigger: HTMLElement, x?: number, y?: number) {
    const rect = trigger.getBoundingClientRect();
    setAnchor({ uid: t.uid, trigger, x: x || rect.left, y: y || rect.bottom });
  }
  function dragTab(e: React.PointerEvent<HTMLButtonElement>, t: Tab) {
    const state = drag.current;
    const list = strip.current;
    if (!state || !list || !e.currentTarget.hasPointerCapture(e.pointerId))
      return;
    const delta = e.clientX - state.start;
    if (Math.abs(delta) < 5 && !state.moving) return;
    state.moving = true;
    const from = tabs.indexOf(t);
    const current = e.currentTarget.parentElement!;
    const items = Array.from(list.children) as HTMLElement[];
    const peers = items.filter((_, i) => !!tabs[i].pinned === !!t.pinned);
    const first = peers[0],
      last = peers[peers.length - 1];
    const dx = Math.max(
      first.offsetLeft - current.offsetLeft,
      Math.min(
        delta,
        last.offsetLeft +
          last.offsetWidth -
          current.offsetLeft -
          current.offsetWidth,
      ),
    );
    // Compare the leading edge with the neighbour's midpoint. When a
    // wide tab meets a narrow one, their centres may never cross.
    const left = current.offsetLeft + dx;
    const right = left + current.offsetWidth;
    state.position = from;
    for (const [i, el] of items.entries()) {
      if (!!tabs[i].pinned !== !!t.pinned) continue;
      const mid = el.offsetLeft + el.offsetWidth / 2;
      if (
        (i < from && mid >= left && state.position === from) ||
        (i > from && mid <= right)
      )
        state.position = i;
    }
    current.classList.add("dragging");
    const width = current.offsetWidth;
    items.forEach((el, i) => {
      const shift =
        i === from
          ? dx
          : i >= state.position && i < from
            ? width
            : i > from && i <= state.position
              ? -width
              : 0;
      el.style.translate = shift + "px";
    });
  }
  function finishDrag(t: Tab, commit: boolean) {
    const state = drag.current;
    drag.current = null;
    if (!state?.moving || !strip.current) return;
    for (const el of strip.current.querySelectorAll<HTMLElement>(".tab")) {
      el.classList.remove("dragging");
      el.style.removeProperty("translate");
    }
    if (commit) {
      select(t);
      actions.move(t, state.position);
    }
  }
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
  }, [active, tabs]);

  return (
    <header className="titlebar" data-tauri-drag-region="deep">
      <div className="titlebar-brand">
        <img src={logo} alt="" draggable={false} width="23" height="23" />
        <strong>Quarry</strong>
        <span className="spacer" />
        <IconBtn
          title={shortcut("사이드바 표시 전환 (⌘B)")}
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
            onContextMenu={(e) => {
              e.preventDefault();
              showMenu(
                t,
                e.currentTarget.querySelector("button")!,
                e.clientX,
                e.clientY,
              );
            }}
            onMouseDown={(e) => {
              if (e.button === 1) closeTab(t);
            }}
          >
            <button
              aria-label={t.title}
              aria-haspopup="menu"
              aria-keyshortcuts="Shift+F10"
              aria-expanded={target === t}
              onKeyDown={(e) => {
                if (e.shiftKey && e.key === "F10") {
                  e.preventDefault();
                  showMenu(t, e.currentTarget);
                }
              }}
              onPointerDown={(e) => {
                if (e.button !== 0 || !e.isPrimary || e.ctrlKey) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = {
                  start: e.clientX,
                  position: tabs.indexOf(t),
                  moving: false,
                };
              }}
              onPointerMove={(e) => dragTab(e, t)}
              onPointerUp={() => finishDrag(t, true)}
              onLostPointerCapture={() => finishDrag(t, false)}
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
            {t.pinned ? (
              <IconBtn
                className="unpin"
                title={t.title + " 고정 해제"}
                onClick={() => actions.pin(t)}
              >
                <Pin />
              </IconBtn>
            ) : (
              <IconBtn title={t.title + " 닫기"} onClick={() => closeTab(t)}>
                <X />
              </IconBtn>
            )}
          </div>
        ))}
      </div>
      {anchor && target && (
        <TabMenu
          tab={target}
          anchor={anchor}
          actions={actions}
          many={{
            other: closableTabs(tabs, target, "other", dirty, busy).length,
            right: closableTabs(tabs, target, "right", dirty, busy).length,
          }}
          close={() => closeTab(target)}
          openConsole={() => openConsole(target)}
          dismiss={dismiss}
        />
      )}
      <IconBtn title="새 콘솔 열기" onClick={() => openConsole()}>
        <Plus />
      </IconBtn>
      <span className="spacer drag-space" />
      <button
        className="plain switch-trigger"
        title={shortcut("탭, 쿼리 및 작업 찾기 (⌘P)")}
        aria-label="빠른 전환"
        onClick={openSwitcher}
      >
        <Search size={14} />
        빠른 전환 <kbd>{shortcut("⌘ P")}</kbd>
      </button>
      {platform === "windows" && <WindowControls />}
    </header>
  );
}
