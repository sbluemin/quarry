import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  BookMarked,
  Braces,
  ChartNoAxesColumn,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleStop,
  Clock3,
  Copy,
  Database,
  Download,
  Filter,
  Search,
  GripHorizontal,
  ListFilter,
  ListStart,
  TextSelect,
  LockKeyhole,
  PenLine,
  CircleCheck,
  ListTree,
  PanelRight,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  SquareTerminal,
  Table2,
  Timer,
  Trash2,
  WandSparkles,
  X,
} from "lucide-react";
import {
  api,
  uid,
  asGrid,
  csv,
  pretty,
  records,
  redis,
  sql,
  type Edit,
  type GridData,
  type Output,
  type Profile,
  type Request,
  type Snippet,
  type Tab,
  type Target,
} from "./core";
import { Brand, Confirm, ErrorBox, IconBtn, Modal, Spinner } from "./ui";
import { PageFind, RunClock } from "./PageFind";
import { createAssistCatalog, rememberFields } from "./assist/catalog";
import { Editor, type EditorHandle } from "./Editor";
import { Chart, copy, Grid, Inspector, type Selection } from "./Grid";

type Props = {
  t: Tab;
  p: Profile;
  active: boolean;
  theme: string;
  autoAssist: boolean;
  objects?: Output["objects"];
  pageSize: number;
  revision: number;
  dirty: (v: boolean) => void;
  edit: (v: Edit) => void;
  notify: (s: string) => void;
  openConsole: (t: Target, query?: string, limit?: number) => void;
  busy: (value: boolean) => void;
  configure: () => void;
  record: (s: Snippet) => void;
  bookmark: (s: Snippet) => boolean;
  refreshTree: () => void;
};
type View = "grid" | "json" | "chart" | "structure";
const empty: GridData = { columns: [], rows: [] };
const pageSizes = [25, 50, 100, 250, 500, 1000];
function structure(out: Output): GridData {
  if (out.rows.length) return out;
  return {
    columns: [
      "열 이름",
      "데이터 형식",
      "기본 키",
      "NULL 허용",
      "자동 생성",
    ].map((name) => ({ name, kind: "" })),
    rows: out.columns.map((c) => [
      c.name,
      c.kind,
      c.primary ? "PK" : "",
      c.nullable ? "예" : "아니요",
      c.generated ? "예" : "아니요",
    ]),
  };
}
export function Workspace(props: Props) {
  const { t, p, edit, notify, active } = props;
  const object = t.object,
    isRedis = redis(p.engine),
    isMongo = p.engine === "mongodb",
    isSql = sql(p.engine);
  const [text, setText] = useState(t.text ?? "");
  const catalog = useMemo(
    () => createAssistCatalog(p, t.database, props.objects),
    [p, t.database, props.objects],
  );
  const savedText = useRef(t.text ?? "");
  const queryName = useRef<HTMLInputElement>(null);
  function markSaved() {
    savedText.current = text;
    props.dirty(false);
  }
  const editor = useRef<EditorHandle>(null);
  const [editorHeight, setEditorHeight] = useState(270);
  const [view, setView] = useState<View>("grid");
  const describe = view === "structure";
  const [limit, setLimit] = useState(props.pageSize);
  const [filter, setFilter] = useState("");
  const [draft, setDraft] = useState("");
  const [sort, setSort] = useState("");
  const [desc, setDesc] = useState(false);
  const [pages, setPages] = useState([{ offset: 0, cursor: "" }]);
  const { offset, cursor } = pages.at(-1)!;
  const [rev, setRev] = useState(0);
  const [out, setOut] = useState<Output>();
  const [error, setError] = useState("");
  const [job, setJob] = useState("");
  const running = useRef("");
  const [confirm, setConfirm] = useState("");
  const [saveName, setSaveName] = useState<string | null>(null);
  const saving = saveName != null;
  useEffect(() => {
    if (saving) {
      queryName.current?.focus();
      queryName.current?.select();
    }
  }, [saving]);
  const [sel, setSel] = useState<Selection>();
  const [inspect, setInspect] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [find, setFind] = useState(false);
  const [searchMatch, setMatch] = useState<Selection & { seq: number }>();
  const [lastRun, setLastRun] = useState<{
    query: string;
    source: string;
    limit: number;
  }>();
  const [preview, setPreview] = useState(false);
  const [hasSelection, setHasSelection] = useState(false);
  const [outputId, setOutputId] = useState(0);
  const prevRev = useRef(props.revision);
  const box = useRef<HTMLElement>(null);
  const data = useMemo(
    () => (out ? (describe ? structure(out) : asGrid(out, isMongo)) : empty),
    [out, describe, isMongo],
  );
  useEffect(() => {
    if (!isMongo || describe || !data.columns.length) return;
    let collection = object?.name;
    if (!object && lastRun) {
      // An aggregation can reshape documents. Learn only from find and browse.
      try {
        const { find } = JSON.parse(lastRun.query);
        if (typeof find === "string") collection = find;
      } catch {
        return;
      }
    }
    if (collection) rememberFields(p, t.database, collection, data.columns);
  }, [isMongo, describe, data, object, lastRun, p, t.database]);
  const json = () =>
    pretty(isMongo && !describe ? out?.documents : records(data));
  const ready = !!out && !job && !error;
  const metadata = isRedis && object ? out?.documents[0] : undefined;
  const kind = metadata ? String(metadata.type) : object?.kind;
  const canWrite = !p.readOnly && !!object && kind !== "view" && !describe;
  const hasKey = isRedis || data.columns.some((c) => c.primary);
  const row = sel && data.rows[sel.row];
  const multiRow = !!sel?.anchor && sel.anchor.row !== sel.row;
  const canEdit =
    view === "grid" &&
    !multiRow &&
    canWrite &&
    ready &&
    hasKey &&
    !!row &&
    (!isRedis || ["string", "hash", "list", "zset"].includes(kind!));
  const canRemove =
    !multiRow &&
    canWrite &&
    ready &&
    hasKey &&
    (isRedis || (view === "grid" && !!row));
  const canInsert = canWrite && ready && (!isRedis || kind !== "string");
  function change(mode: Edit["mode"], selected = true) {
    if (!object) return;
    edit({
      mode,
      target: {
        id: p.id,
        database: t.database,
        object: { ...object, kind: kind! },
      },
      columns: data.columns,
      row: selected ? row : undefined,
      doc: sel && isMongo && selected ? out?.documents[sel.row] : undefined,
      ttl: metadata?.ttl as number | undefined,
    });
  }
  const stale = !!(
    lastRun &&
    out &&
    (lastRun.source !== text || lastRun.limit !== limit || error)
  );
  function findInPage() {
    setFind(true);
    requestAnimationFrame(() =>
      box.current
        ?.querySelector<HTMLInputElement>(".page-find input")
        ?.select(),
    );
  }
  function closeFind() {
    setFind(false);
    setMatch(undefined);
    box.current?.querySelector<HTMLElement>(".grid")?.focus();
  }
  function resetFilter() {
    setDraft("");
    setFilter("");
    first();
    reload();
  }
  function first() {
    setPages([{ offset: 0, cursor: "" }]);
  }
  function reload() {
    setRev((n) => n + 1);
  }
  function sortOn(name: string) {
    if (isRedis && name !== "score") return;
    if (sort === name && desc) {
      setSort("");
      setDesc(false);
    } else {
      setDesc(sort === name);
      setSort(name);
    }
    first();
  }
  function resize(e: React.PointerEvent) {
    const y = e.clientY,
      max = (box.current?.clientHeight ?? 680) - 228;
    const move = (ev: PointerEvent) =>
      setEditorHeight(
        Math.max(95, Math.min(max, editorHeight + ev.clientY - y)),
      );
    window.addEventListener("pointermove", move);
    window.addEventListener(
      "pointerup",
      () => window.removeEventListener("pointermove", move),
      { once: true },
    );
  }
  async function run(request: Request) {
    const id = uid();
    if (running.current) void api.cancel(running.current);
    running.current = id;
    setJob(id);
    setError("");
    if (request.action !== "execute") setOut(undefined);
    else props.busy(true);
    setMatch(undefined);
    setFind(false);
    setSel(undefined);
    setInspect(false);
    try {
      const result = await api.run(p.id, request, id);
      if (running.current !== id) return;
      setOut(result);
      setOutputId((n) => n + 1);
      if (request.action === "execute") {
        setLastRun({ query: request.query!, source: text, limit });
        props.record({
          id: p.id,
          database: t.database,
          query: request.query!,
          label: t.title,
          limit,
          date: Date.now(),
          ms: result.elapsedMs,
        });
        if (request.confirmed) props.refreshTree();
      }
    } catch (e) {
      if (running.current !== id) return;
      if (String(e) === "QUARRY_CONFIRM_REQUIRED" && request.query)
        setConfirm(request.query);
      else setError(String(e));
    } finally {
      if (running.current === id) {
        if (request.action === "execute") props.busy(false);
        setJob("");
        running.current = "";
      }
    }
  }
  function execute(query: string, confirmed = false) {
    if (!query.trim() || running.current) return;
    setView("grid");
    run({ action: "execute", database: t.database, query, limit, confirmed });
  }
  useEffect(
    () => () => {
      const job = running.current;
      running.current = "";
      if (job) void api.cancel(job);
    },
    [],
  );
  useEffect(() => {
    if (!object) return;
    run({
      action: describe ? "describe" : "browse",
      database: t.database,
      schema: object.schema,
      object: object.name,
      filter,
      sort,
      desc,
      limit,
      offset,
      cursor,
    });
  }, [describe, limit, filter, sort, desc, offset, cursor, rev]);
  useEffect(() => {
    if (props.revision > 0 && prevRev.current !== props.revision) {
      prevRev.current = props.revision;
      reload();
    }
  }, [props.revision]);
  useEffect(() => {
    if (active && !object) editor.current?.focus();
  }, [active]);
  useEffect(() => {
    if (!active) return;
    function keydown(e: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      if (e.defaultPrevented || e.isComposing) return;
      const shortcut = e.metaKey || e.ctrlKey;
      if (
        shortcut &&
        e.key.toLowerCase() === "l" &&
        object &&
        !isRedis &&
        !describe
      ) {
        e.preventDefault();
        box.current?.querySelector<HTMLInputElement>(".filter input")?.select();
      }
      if (
        shortcut &&
        e.key.toLowerCase() === "f" &&
        ready &&
        (view === "grid" || describe) &&
        (object || !(e.target as HTMLElement).closest(".quarry-editor"))
      ) {
        e.preventDefault();
        findInPage();
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "s" && !object) {
        e.preventDefault();
        setSaveName(t.title);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "r" && object) {
        e.preventDefault();
        reload();
      }
      if (e.key === "Escape" && !(e.target as HTMLElement).closest(".filter")) {
        if (find) closeFind();
        else if (inspect) setInspect(false);
      }
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [active, inspect, find, ready, view, t.title]);
  async function download(format: "csv" | "json" | "sql" | "txt") {
    try {
      const contents =
        format === "csv" ? csv(data) : format === "json" ? json() : text;
      const done = await api.export(t.title, format, contents);
      if (done) {
        notify("파일을 저장했습니다.");
        setExporting(false);
      }
    } catch (e) {
      notify("저장 실패 · " + String(e));
      setExporting(false);
    }
  }
  const cancel = (
    <button disabled={!job} className="stop" onClick={() => api.cancel(job)}>
      <CircleStop size={14} />
      대기 취소
    </button>
  );
  const count = data.rows.length;
  const editingObject = !!object && !describe;
  const pendingFilter = draft.trim() !== filter;
  const canFind = ready && !!count && (view === "grid" || describe);
  const searchButton = (
    <IconBtn
      title="현재 페이지에서 찾기 (⌘F)"
      className={find && canFind ? "on" : ""}
      disabled={!canFind}
      onClick={() => (find ? closeFind() : findInPage())}
    >
      <Search />
    </IconBtn>
  );
  const emptyPage = (
    <div className="empty-body">
      {filter && editingObject ? (
        <ListFilter size={22} />
      ) : (
        <Table2 size={22} />
      )}
      <strong>표시할 데이터가 없습니다.</strong>
      {editingObject && filter ? (
        <>
          <span>조건과 일치하는 결과가 없습니다.</span>
          <button onClick={resetFilter}>조건 지우고 다시 조회</button>
        </>
      ) : editingObject && pages.length > 1 ? (
        <button onClick={first}>첫 페이지로</button>
      ) : !object ? (
        <span>실행한 쿼리의 조건을 확인하세요.</span>
      ) : null}
    </div>
  );
  const showPageQuery = object && !describe && !!out?.sourceQuery;
  const viewOptions = [
    ["grid", Table2, "데이터"],
    ["json", Braces, "JSON"],
    ["chart", ChartNoAxesColumn, "차트"],
    ["structure", ListTree, isMongo ? "인덱스" : "구조"],
  ] as const;
  return (
    <section className="workspace" hidden={!active} ref={box}>
      <div className="worktop">
        <button
          className="crumb"
          onClick={props.configure}
          title={p.host + ":" + p.port + " · 연결 설정"}
        >
          <Brand engine={p.engine} size={17} />
          <span className="ell">{p.name}</span>
        </button>
        <ChevronRight size={13} />
        <Database size={14} />
        <span className="ell">
          {t.database ? (isRedis ? "DB " + t.database : t.database) : "기본 DB"}
        </span>
        {object?.schema && (
          <>
            <ChevronRight size={13} />
            {object.schema}
          </>
        )}
        <ChevronRight size={13} />
        <strong className="ell">{t.title}</strong>
        <span className="spacer" />
        <button
          className={"mode-chip plain " + (p.readOnly ? "read-only" : "")}
          onClick={props.configure}
          title="연결 설정 열기"
        >
          {p.readOnly ? <LockKeyhole size={12} /> : <PenLine size={12} />}
          {p.readOnly ? "읽기 전용" : "쓰기 가능"}
        </button>
        {object && (
          <button
            className="plain open-sql"
            disabled={!!job}
            title={
              showPageQuery
                ? isRedis
                  ? "현재 키의 조회 명령 열기"
                  : "적용된 조건과 정렬로 현재 페이지의 쿼리 열기"
                : "기본 조회 콘솔 열기"
            }
            onClick={() =>
              props.openConsole(
                t,
                showPageQuery ? out?.sourceQuery : undefined,
                limit,
              )
            }
          >
            <SquareTerminal size={15} />
            콘솔 열기
          </button>
        )}
      </div>
      {object ? (
        <div className="toolrow">
          <div className="segments">
            {viewOptions.map(([key, Icon, title]) =>
              key === "structure" && isRedis ? null : (
                <button
                  title={title}
                  aria-label={title}
                  aria-pressed={view === key}
                  className={view === key ? "sel" : ""}
                  key={key}
                  onClick={() => setView(key)}
                >
                  <Icon size={15} />
                  <span>{title}</span>
                </button>
              ),
            )}
          </div>
          <span className="spacer" />
          {searchButton}
          {job ? (
            cancel
          ) : (
            <IconBtn title="데이터 새로고침 (⌘R)" onClick={reload}>
              <RefreshCw />
            </IconBtn>
          )}
          {!describe && (
            <>
              {isRedis && (
                <IconBtn
                  title="만료 시간 설정"
                  disabled={!canWrite || !ready}
                  onClick={() => change("ttl")}
                >
                  <Timer />
                </IconBtn>
              )}
              {canWrite && kind !== "string" && (
                <button
                  className="plain add-row"
                  disabled={!canInsert}
                  onClick={() => change(isRedis ? "update" : "insert", false)}
                >
                  <Plus size={16} />
                  {isRedis ? "요소 추가" : isMongo ? "문서 추가" : "행 추가"}
                </button>
              )}
              <IconBtn
                title={!hasKey && out ? "기본 키가 없습니다" : "선택 항목 편집"}
                disabled={!canEdit}
                onClick={() => change("update")}
              >
                <Pencil />
              </IconBtn>
              <IconBtn
                title={isRedis ? "키 삭제" : "선택 항목 삭제"}
                disabled={!canRemove}
                onClick={() => change("delete")}
              >
                <Trash2 />
              </IconBtn>
              <i className="sep" />
            </>
          )}
          <IconBtn
            title="내보내기"
            disabled={!out || !data.columns.length}
            onClick={() => setExporting(true)}
          >
            <Download />
          </IconBtn>
          <IconBtn
            title="상세 패널"
            disabled={view !== "grid" || !count}
            className={inspect ? "on" : ""}
            onClick={() => {
              if (!sel) setSel({ row: 0, col: 0 });
              setInspect(!inspect);
            }}
          >
            <PanelRight />
          </IconBtn>
        </div>
      ) : (
        <>
          <div className="console-actions">
            {job ? (
              cancel
            ) : (
              <button
                className="primary"
                disabled={!text.trim()}
                onClick={() => execute(editor.current?.selection() || text)}
              >
                <Play size={13} fill="currentColor" />
                {hasSelection ? "실행 · 선택 영역" : "실행"} <kbd>⌘ ↵</kbd>
              </button>
            )}
            <button
              className="plain assist-trigger"
              title="쿼리 어시스트 열기 (⌘J 또는 Ctrl+Space)"
              aria-label="쿼리 어시스트"
              aria-keyshortcuts="Meta+J Control+Space"
              onClick={() => editor.current?.assist()}
            >
              <ListStart size={15} />
              <span>쿼리 어시스트</span>
              <kbd>⌘ J</kbd>
            </button>
            {isSql && (
              <button
                className="plain select-statement"
                title="커서가 있는 SQL 문장 선택 (⇧⌘L)"
                aria-label="현재 문장 선택"
                disabled={!text.trim()}
                onClick={() => {
                  if (!editor.current?.selectStatement())
                    notify(
                      "SQL 문장 안에 커서를 두거나 실행할 부분을 직접 선택하세요.",
                    );
                }}
              >
                <TextSelect size={15} />
                <span>문장 선택</span>
              </button>
            )}
            <i className="sep" />
            <IconBtn
              title="쿼리 정렬"
              onClick={() =>
                editor.current?.format().catch((e) => notify(String(e)))
              }
            >
              <WandSparkles />
            </IconBtn>
            <IconBtn
              title="쿼리 저장 (⌘S)"
              onClick={() => setSaveName(t.title)}
            >
              <BookMarked />
            </IconBtn>
            <IconBtn
              title="쿼리 파일로 저장"
              onClick={() => download(isSql ? "sql" : "txt")}
            >
              <Download />
            </IconBtn>
            <span className="spacer" />
            <small>
              {isMongo ? "MongoDB JSON 명령" : isRedis ? "Redis 명령" : "SQL"} ·
              최대
            </small>
            <select
              aria-label="최대 행 수"
              value={limit}
              onChange={(e) => setLimit(+e.target.value)}
            >
              {pageSizes.map((v) => (
                <option value={v} key={v}>
                  {v}행
                </option>
              ))}
            </select>
          </div>
          <div className="editorbox" style={{ height: editorHeight }}>
            <Editor
              engine={p.engine}
              value={text}
              onChange={(value) => {
                setText(value);
                props.dirty(value !== savedText.current);
              }}
              selectionChanged={setHasSelection}
              run={execute}
              api={editor}
              catalog={catalog}
              autoAssist={props.autoAssist}
              theme={props.theme}
            />
          </div>
          <div
            className="split"
            role="separator"
            aria-label="편집기 높이 조절"
            aria-orientation="horizontal"
            tabIndex={0}
            title="드래그해서 높이 조절 · 두 번 클릭해서 원래대로"
            onPointerDown={resize}
            onKeyDown={(e) => {
              if (["ArrowUp", "ArrowDown"].includes(e.key)) {
                e.preventDefault();
                setEditorHeight((n) =>
                  Math.max(
                    95,
                    Math.min(
                      (box.current?.clientHeight ?? 680) - 228,
                      n + (e.key === "ArrowUp" ? -24 : 24),
                    ),
                  ),
                );
              }
            }}
            onDoubleClick={() => setEditorHeight(270)}
          >
            <GripHorizontal size={16} />
          </div>
          <div className="results-bar">
            <strong>{stale ? "이전 실행 결과" : "실행 결과"}</strong>
            {stale && !error && <small className="stale">편집 후 미실행</small>}
            {out && (
              <>
                <i className="sep" />
                {viewOptions.slice(0, 3).map(([key, Icon, label]) => (
                  <IconBtn
                    key={key}
                    title={label}
                    onClick={() => setView(key)}
                    className={view === key ? "on" : ""}
                  >
                    <Icon />
                  </IconBtn>
                ))}
              </>
            )}
            <span className="spacer" />
            {!job && out && lastRun && (
              <button
                className="plain executed"
                onClick={() => setPreview(true)}
                title="이 결과를 만든 명령 확인"
              >
                <SquareTerminal size={14} />
                {lastRun.query !== lastRun.source
                  ? "선택 영역 실행됨"
                  : "실행문 보기"}
              </button>
            )}
            {out && !job && searchButton}
            {out && !job && (
              <IconBtn
                title="결과 내보내기"
                disabled={!data.columns.length}
                onClick={() => setExporting(true)}
              >
                <Download />
              </IconBtn>
            )}
          </div>
        </>
      )}
      {editingObject &&
        (isRedis ? (
          <div className="redismeta">
            <KeyDisplay message={out?.message ?? ""} />
            {kind === "zset" && (
              <button className="plain" onClick={() => sortOn("score")}>
                {desc ? "높은 점수순" : "낮은 점수순"}
              </button>
            )}
          </div>
        ) : (
          <form
            className={
              "filter " +
              (filter ? "filtered" : "") +
              (pendingFilter ? " pending" : "")
            }
            onSubmit={(e) => {
              e.preventDefault();
              setFilter(draft.trim());
              first();
              reload();
            }}
          >
            <Filter size={14} />
            <b>{isMongo ? "FILTER" : "WHERE"}</b>
            <input
              aria-label="필터 조건"
              spellCheck={false}
              placeholder={
                isMongo
                  ? '{"status":"paid"}'
                  : "조건을 입력하세요  ·  " +
                    (data.columns.some((c) => c.name === "status")
                      ? "status = 'paid'"
                      : (data.columns[0]?.name ?? "id") + " IS NOT NULL")
              }
              title="필터 조건 입력 (⌘L) · Enter 적용 · Esc 편집 취소"
              onKeyDown={(e) => {
                if (e.key === "Escape" && !e.nativeEvent.isComposing) {
                  e.stopPropagation();
                  setDraft(filter);
                  e.currentTarget.blur();
                }
              }}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            {pendingFilter ? (
              <small className="pending-label">미적용</small>
            ) : filter ? (
              !error &&
              !job && (
                <small className="applied-label">
                  <CircleCheck size={12} />
                  적용됨
                </small>
              )
            ) : (
              <kbd>⌘ L</kbd>
            )}
            {(draft || filter) && (
              <IconBtn title="필터 초기화" type="button" onClick={resetFilter}>
                <X />
              </IconBtn>
            )}
            <button type="submit" className="plain" title="필터 적용">
              적용 <ArrowRight size={13} />
            </button>
          </form>
        ))}
      {find && canFind && (
        <PageFind
          data={data}
          close={closeFind}
          onMatch={(hit) => {
            if (hit) setSel(hit);
            setMatch((old) =>
              hit ? { ...hit, seq: (old?.seq ?? 0) + 1 } : undefined,
            );
          }}
        />
      )}
      {error && (
        <div className="workerror">
          <ErrorBox error={error} />
          <div className="actions">
            {object && <button onClick={reload}>다시 시도</button>}
            {editingObject && filter && (
              <button onClick={resetFilter}>필터 해제</button>
            )}
            <button onClick={() => copy(error, notify)}>
              <Copy size={13} />
              오류 복사
            </button>
          </div>
        </div>
      )}
      {job ? (
        <div className="center">
          <Spinner />
          <RunClock console={!object} />
        </div>
      ) : !out ? (
        !error && (
          <div className="center console-prompt">
            <SquareTerminal size={23} />
            <strong>쿼리를 실행하면 결과가 여기에 표시됩니다.</strong>
            <span>
              일부만 실행하려면 해당 영역을 선택한 뒤 <kbd>⌘ ↵</kbd>를 누르세요.
            </span>
          </div>
        )
      ) : !data.columns.length &&
        !count &&
        out.affected == null &&
        !out.message ? (
        emptyPage
      ) : !data.columns.length && !count ? (
        <div className="center">
          <Check size={18} />
          {out.message || "실행 완료"}{" "}
          {out.affected != null && " · " + out.affected + "행 반영"}
        </div>
      ) : (
        <>
          <div className="result-body">
            {view === "json" ? (
              <div className="jsonview">
                <IconBtn title="JSON 복사" onClick={() => copy(json(), notify)}>
                  <Copy />
                </IconBtn>
                <pre>{json()}</pre>
              </div>
            ) : view === "chart" ? (
              <Chart data={data} key={outputId} />
            ) : (
              <>
                <Grid
                  key={outputId}
                  empty={emptyPage}
                  searchMatch={searchMatch}
                  data={data}
                  engine={p.engine}
                  edit={canEdit ? () => change("update") : undefined}
                  filter={
                    editingObject && !isRedis
                      ? (condition) => {
                          setDraft(condition);
                          setFilter(condition);
                          first();
                        }
                      : undefined
                  }
                  start={describe ? 0 : offset}
                  sort={describe ? "" : sort}
                  desc={desc}
                  onSort={editingObject && !isRedis ? sortOn : undefined}
                  selection={sel}
                  select={setSel}
                  inspect={() => setInspect(true)}
                  notify={notify}
                />
                {inspect && sel && row && (
                  <Inspector
                    sel={sel}
                    data={data}
                    number={offset + sel.row + 1}
                    edit={canEdit ? () => change("update") : undefined}
                    remove={canRemove ? () => change("delete") : undefined}
                    close={() => setInspect(false)}
                    notify={notify}
                  />
                )}
              </>
            )}
          </div>
        </>
      )}
      {out && !job && (
        <div className="result-foot">
          <span className="result-count">
            <span className="dot" />
            {out.affected != null && !count
              ? "변경 " + out.affected.toLocaleString()
              : count.toLocaleString()}
            행{out.more && !object ? " · 결과 제한" : ""}
          </span>
          <span className="sep" />
          <Clock3 size={13} />
          {out.elapsedMs} ms
          {sel && view === "grid" && (
            <>
              <span className="sep" />
              <span className="ell">
                {sel.anchor && (multiRow || sel.anchor.col !== sel.col)
                  ? Math.abs(sel.row - sel.anchor.row) +
                    1 +
                    "행 × " +
                    (Math.abs(sel.col - sel.anchor.col) + 1) +
                    "열 선택"
                  : offset +
                    sel.row +
                    1 +
                    "행 · " +
                    data.columns[sel.col]?.name}
              </span>
            </>
          )}
          {!object && out.message && data.columns.length > 0 && (
            <span className="ell">{out.message}</span>
          )}
          <span className="spacer" />
          {editingObject && (
            <>
              <select
                aria-label="페이지 행 수"
                value={limit}
                onChange={(e) => {
                  first();
                  setLimit(+e.target.value);
                }}
              >
                {pageSizes.map((v) => (
                  <option key={v} value={v}>
                    {v}행씩
                  </option>
                ))}
              </select>
              <IconBtn
                title="이전 페이지"
                disabled={pages.length <= 1}
                onClick={() => setPages(pages.slice(0, -1))}
              >
                <ChevronLeft />
              </IconBtn>
              <b>
                {count
                  ? (offset + 1).toLocaleString() +
                    " – " +
                    (offset + count).toLocaleString()
                  : "0"}
              </b>
              <IconBtn
                title="다음 페이지"
                disabled={!out.more}
                onClick={() =>
                  setPages([
                    ...pages,
                    { offset: offset + count, cursor: out.cursor },
                  ])
                }
              >
                <ChevronRight />
              </IconBtn>
            </>
          )}
        </div>
      )}
      {preview && lastRun && (
        <Modal title="결과를 만든 명령" close={() => setPreview(false)} wide>
          <section className="modalbody">
            <p>
              {p.name} · {t.database} · 최대 {lastRun.limit}행
            </p>
            <pre>{lastRun.query}</pre>
          </section>
          <footer>
            <button onClick={() => copy(lastRun.query, notify)}>
              <Copy size={14} />
              명령 복사
            </button>
            <button
              className="primary"
              onClick={() => {
                setPreview(false);
                props.openConsole(t, lastRun.query, lastRun.limit);
              }}
            >
              새 콘솔에서 열기
            </button>
          </footer>
        </Modal>
      )}
      {active && confirm && (
        <Confirm
          title="명령 실행 확인"
          body={
            <>
              <p>
                <strong>
                  {p.name} / {t.database}
                </strong>
                에서 아래 명령을 실행합니다. 데이터를 변경하거나 삭제할 수
                있습니다.
              </p>
              <pre>{confirm}</pre>
            </>
          }
          onOk={() => {
            execute(confirm, true);
            setConfirm("");
          }}
          onCancel={() => setConfirm("")}
        />
      )}
      {saveName != null && (
        <Modal title="쿼리 저장" close={() => setSaveName(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (
                props.bookmark({
                  id: p.id,
                  database: t.database,
                  query: text,
                  label: saveName.trim(),
                  limit,
                  date: Date.now(),
                })
              )
                markSaved();
              setSaveName(null);
            }}
          >
            <section className="modalbody">
              <input
                ref={queryName}
                aria-label="쿼리 이름"
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                style={{ width: "100%" }}
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
              />
              {t.bookmarkId && (
                <p>저장된 ‘{t.title}’ 쿼리의 이름과 내용을 업데이트합니다.</p>
              )}
              <p>
                이 Mac에 쿼리 원문이 저장됩니다. 비밀 값이 포함되어 있는지
                확인하세요.
              </p>
            </section>
            <footer>
              <button type="button" onClick={() => setSaveName(null)}>
                취소
              </button>
              <button
                className="primary"
                disabled={!saveName.trim() || !text.trim()}
              >
                저장
              </button>
            </footer>
          </form>
        </Modal>
      )}
      {exporting && (
        <Modal title="결과 내보내기" close={() => setExporting(false)}>
          <section className="modalbody">
            <p>
              {stale && <strong>이전 실행 결과입니다. </strong>}
              현재 페이지의 {count}행만 파일로 저장합니다.{" "}
              {out?.more && "이후 행은 포함되지 않습니다. "} CSV는 수식으로
              해석될 수 있는 문자열 앞에 작은따옴표를 추가합니다.
            </p>
          </section>
          <footer>
            <button onClick={() => download("csv")}>CSV 저장</button>
            <button className="primary" onClick={() => download("json")}>
              JSON 저장
            </button>
          </footer>
        </Modal>
      )}
    </section>
  );
}
function KeyDisplay({ message }: { message: string }) {
  return (
    <>
      <Timer size={14} />
      <span>{message}</span>
      <span className="spacer" />
    </>
  );
}
