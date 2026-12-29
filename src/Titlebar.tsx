import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTabStrip, scrollTabs } from "./useTabStrip";
import { platform, shortcut } from "./platform";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowLeftRight,
  ChevronDown,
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
import {
  closableTabs,
  comparisonLabel,
  sameFilterColumn,
  shortCondition,
} from "./tabActions";
import logo from "./logo.svg";
import type { Profile, Tab } from "./core";
import { TreeLabel } from "./SectionControls";
import { TabIcon } from "./Switcher";
import { IconBtn, Spinner } from "./ui";

// Remember only open IDs. A reorder, pin or filter update must not change
// the return destination or bring back an older version of the tab.
function usePreviousTab(tabs: Tab[], active: string, select: (t: Tab) => void) {
  const [recent, setRecent] = useState<string[]>([]);
  useLayoutEffect(() => {
    const open = new Set(tabs.map((t) => t.uid));
    setRecent((ids) => {
      if (ids[0] === active && ids.length === open.size) return ids;
      return active
        ? [active, ...ids.filter((id) => id !== active && open.has(id))]
        : [];
    });
  }, [active, tabs]);
  const previous = tabs.find((t) => t.uid === recent[1]);
  useEffect(() => {
    if (!previous) return;
    const jump = (e: KeyboardEvent) => {
      if (
        e.key !== "0" ||
        !(e.metaKey || e.ctrlKey) ||
        e.altKey ||
        e.shiftKey ||
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector('dialog[open], [role="menu"]')
      )
        return;
      e.preventDefault();
      if (!e.repeat) select(previous);
    };
    window.addEventListener("keydown", jump);
    return () => window.removeEventListener("keydown", jump);
  }, [previous, select]);
  return previous;
}

// Move focus without changing the workspace until Enter or Space. Otherwise
// the restored editor or grid would consume the next arrow key.
function navigateTabs(e: React.KeyboardEvent<HTMLDivElement>) {
  if (
    e.defaultPrevented ||
    e.altKey ||
    e.ctrlKey ||
    e.metaKey ||
    e.shiftKey ||
    !["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(e.key)
  )
    return;
  const strip = e.currentTarget;
  const tab = (e.target as HTMLElement).closest(".tab");
  if (!tab) return;
  e.preventDefault();
  const next =
    e.key === "Escape"
      ? strip.querySelector(".active")
      : e.key === "Home"
        ? strip.firstElementChild
        : e.key === "End"
          ? strip.lastElementChild
          : e.key === "ArrowLeft"
            ? (tab.previousElementSibling ?? strip.lastElementChild)
            : (tab.nextElementSibling ?? strip.firstElementChild);
  next?.querySelector("button")?.focus({ preventScroll: true });
}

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
  const strip = useTabStrip(tabs, active, ".tab.active");
  const previous = usePreviousTab(tabs, active, select);
  const [overflow, setOverflow] = useState({ hidden: 0, unsaved: 0 });
  useLayoutEffect(() => {
    const node = strip.current!;
    const items = Array.from(node.querySelectorAll<HTMLElement>(".tab"));
    function measure() {
      const bounds = node.getBoundingClientRect();
      node.toggleAttribute("data-clip-left", node.scrollLeft > 1);
      node.toggleAttribute(
        "data-clip-right",
        node.scrollWidth - node.clientWidth - node.scrollLeft > 1,
      );
      let hidden = 0,
        unsaved = 0;
      const rects = items.map((item) => item.getBoundingClientRect());
      for (const [i, rect] of rects.entries()) {
        // Keep the start of the title readable in a partially visible tab.
        // Move only its contents, leaving scroll and drag geometry intact.
        const inset = bounds.left - rect.left;
        items[i].toggleAttribute(
          "data-sliver",
          Math.min(rect.right, bounds.right) -
            Math.max(rect.left, bounds.left) <
            85,
        );
        if (inset > 1 && inset < rect.width)
          items[i].style.setProperty("--title-inset", Math.ceil(inset) + "px");
        else items[i].style.removeProperty("--title-inset");
        if (rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1)
          continue;
        hidden++;
        if (dirty[tabs[i].uid]) unsaved++;
      }
      setOverflow((prev) =>
        prev.hidden === hidden && prev.unsaved === unsaved
          ? prev
          : { hidden, unsaved },
      );
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    items.forEach((item) => observer.observe(item));
    node.addEventListener("scroll", measure, { passive: true });
    measure();
    return () => {
      node.removeEventListener("scroll", measure);
      observer.disconnect();
    };
  }, [tabs, dirty, strip]);
  const overflowText = overflow.hidden
    ? "화면 밖 탭 " +
      overflow.hidden +
      "개" +
      (overflow.unsaved ? " · 미저장 " + overflow.unsaved + "개" : "")
    : "";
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
  function tabTitle(t: Tab) {
    return [
      profile(t.id)?.name,
      t.database,
      t.object?.schema,
      t.title,
      t.browse?.filter,
    ]
      .filter(Boolean)
      .join(" / ");
  }
  const mixed = tabs.some((t) => t.id !== tabs[0].id);
  function tabContext(t: Tab) {
    const peers = tabs.filter((o) => o.uid !== t.uid && o.title === t.title);
    const connection = profile(t.id);
    const name = connection?.name;
    const sameName =
      mixed && tabs.some((o) => o.id !== t.id && profile(o.id)?.name === name);
    const otherDbs = tabs.some(
      (o) => o.id === t.id && o.database !== t.database,
    );
    const otherSchemas = peers.some(
      (o) =>
        o.id === t.id &&
        o.database === t.database &&
        o.object?.schema !== t.object?.schema,
    );
    // Comparisons can span both conditions and sources. Keep both visible
    // when "all / paid" is repeated in two connections.
    const source = [
      mixed ? name : "",
      sameName && connection ? connection.host + ":" + connection.port : "",
      otherDbs ? t.database : "",
      otherSchemas ? t.object?.schema : "",
    ]
      .filter(Boolean)
      .join(" · ");
    if (!peers.length && !source) return null;
    const filtered =
      peers.length > 0 &&
      t.object &&
      (t.browse?.filter || peers.some((o) => o.browse?.filter));
    const valueOnly = !!source && !!filtered && sameFilterColumn(t, peers);
    const condition =
      comparisonLabel(t, tabs, valueOnly) ??
      (filtered ? shortCondition(t.browse?.filter ?? "", valueOnly) : "");
    if (!source && !condition) return null;
    return (
      <small className="tab-context ell">
        {source && <TreeLabel name={source} title={tabTitle(t)} />}
        {source && condition && " · "}
        {condition && <TreeLabel name={condition} title={tabTitle(t)} />}
      </small>
    );
  }
  return (
    <header className="titlebar" data-tauri-drag-region="deep">
      <div className="titlebar-brand">
        <img src={logo} alt="" draggable={false} width="23" height="23" />
        <strong>Quarry</strong>
        <span className="spacer" />
        {previous && (
          <IconBtn
            title={
              shortcut("직전 탭으로 전환 (⌘0)") + "\n" + tabTitle(previous)
            }
            aria-label="직전 탭으로 전환"
            aria-description={tabTitle(previous)}
            aria-keyshortcuts="Meta+0 Control+0"
            onClick={() => select(previous)}
          >
            <ArrowLeftRight />
          </IconBtn>
        )}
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
        onWheel={scrollTabs}
        onKeyDown={navigateTabs}
        onFocus={(e) => {
          if (e.target.matches(":focus-visible"))
            e.target
              .closest(".tab")
              ?.scrollIntoView({ inline: "nearest", block: "nearest" });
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
            title={tabTitle(t)}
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
              aria-description={[
                profile(t.id)?.name,
                t.database,
                t.object?.schema,
                t.browse?.filter,
              ]
                .filter(Boolean)
                .join(" · ")}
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
              <span className="tab-label">
                <TabIcon t={t} p={profile(t.id)} />
                <TreeLabel name={t.title} title={tabTitle(t)} />
                {tabContext(t)}
                {busy[t.uid] && <Spinner />}
                {dirty[t.uid] && (
                  <i title="저장하지 않은 변경" className="dot" />
                )}
              </span>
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
        title={
          shortcut("탭, 객체, 쿼리 및 작업 찾기 (⌘P)") +
          (overflowText ? " · " + overflowText : "")
        }
        aria-description={overflowText || undefined}
        aria-label="빠른 전환"
        onClick={openSwitcher}
      >
        {overflow.hidden ? (
          <>
            <ChevronDown size={14} />
            {tabs.length}개 탭
            {!!overflow.unsaved && (
              <i
                className="dot"
                title={"화면 밖 미저장 탭 " + overflow.unsaved + "개"}
              />
            )}
          </>
        ) : (
          <>
            <Search size={14} />
            빠른 전환
          </>
        )}{" "}
        <kbd>{shortcut("⌘ P")}</kbd>
      </button>
      {platform === "windows" && <WindowControls />}
    </header>
  );
}
