import { platform, shortcut } from "./platform";
import { useRef, useState, type MouseEventHandler } from "react";
import {
  ChevronRight,
  Check,
  Copy,
  Keyboard,
  LockKeyhole,
  Plus,
  Search,
  SquareTerminal,
  X,
} from "lucide-react";
import { engines, redis, type Engine, type Profile, type Target } from "./core";
import { Brand, IconBtn, Modal } from "./ui";
import logo from "./logo.svg";
import "./welcome.css";

type Props = {
  profiles: Profile[];
  paused?: Target;
  resume: (target: Target) => void;
  connect: (engine?: Engine) => void;
  console: (target: Target) => void;
  demo: () => void;
  prepareDemo: MouseEventHandler<HTMLButtonElement>;
  help: MouseEventHandler<HTMLButtonElement>;
  browse: () => void;
};

function endpoint(p: Profile) {
  const db = redis(p.engine) ? "DB " + (p.database || "0") : p.database;
  return [engines[p.engine][0], p.host + ":" + p.port, db]
    .filter(Boolean)
    .join("  ·  ");
}

export function DemoGuide({ close }: { close: () => void }) {
  const [copied, setCopied] = useState(false);
  const commands = [
    "git clone --depth 1 https://github.com/sbluemin/quarry.git",
    "cd quarry",
    platform === "windows" ? "npm.cmd run demo" : "npm run demo",
  ].join("\n");
  const code = useRef<HTMLPreElement>(null);
  async function copyCommands() {
    try {
      await navigator.clipboard.writeText(commands);
      setCopied(true);
    } catch {
      if (code.current) window.getSelection()?.selectAllChildren(code.current);
    }
  }
  return (
    <Modal title="개발용 데모 준비" close={close}>
      <section className="modalbody demo-steps">
        <p>
          Git과 Node.js 26을 설치하고 Docker Desktop을 실행하세요. 터미널에서
          아래 명령을 실행하려면 저장소 접근 권한이 필요합니다.
        </p>
        <pre ref={code}>{commands}</pre>
        <p>
          준비가 끝나면 Quarry에서 데모를 여세요. 연결 7개를 추가하고 MySQL의{" "}
          <code>quarry_demo.orders</code>를 엽니다.
        </p>
        <small>
          로컬 테스트 전용입니다. SQL Server Developer 사용 조건이 적용되며
          재실행하면 예제 데이터 일부가 초기화됩니다.
        </small>
      </section>
      <footer>
        <button onClick={copyCommands}>
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? "복사됨" : "명령 복사"}
        </button>
        <button className="primary" onClick={close}>
          완료
        </button>
      </footer>
    </Modal>
  );
}

export function Welcome({
  profiles,
  connect,
  console: openConsole,
  paused,
  resume,
  demo,
  prepareDemo,
  help,
  browse,
}: Props) {
  const [filter, setFilter] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const firstRun = profiles.length === 0;
  const previous = profiles.find((p) => p.id === paused?.id);
  const canFilter = profiles.length > 6;
  const query = canFilter ? filter.trim().toLowerCase() : "";
  const terms = query.split(/\s+/);
  const shown = query
    ? profiles.filter((p) => {
        const text = (p.name + " " + endpoint(p)).toLowerCase();
        return terms.every((term) => text.includes(term));
      })
    : profiles;
  const open = (p: Profile) => openConsole({ id: p.id, database: p.database });
  function updateFilter(value: string) {
    setFilter(value);
    list.current?.scrollTo(0, 0);
  }
  function clearFilter() {
    updateFilter("");
    field.current?.focus();
  }

  return (
    <section aria-label="시작" className="quarry-home">
      <div className="home-content">
        <header>
          <img width={44} height={44} src={logo} alt="" />
          <div>
            <h1>Quarry</h1>
            <p>
              {firstRun
                ? "연결할 데이터베이스를 선택하세요."
                : "데이터베이스 작업 공간"}
            </p>
          </div>
          <span className="spacer" />
          {!firstRun && (
            <button
              className="primary"
              onClick={() => connect()}
              aria-label="새 연결"
            >
              <Plus size={16} /> 새 연결 <kbd>{shortcut("⌘ N")}</kbd>
            </button>
          )}
        </header>

        {firstRun ? (
          <>
            <div
              className="home-engines"
              role="group"
              aria-label="데이터베이스 연결"
            >
              {(Object.keys(engines) as Engine[]).map((engine) => (
                <button
                  key={engine}
                  onClick={() => connect(engine)}
                  aria-label={engines[engine][0] + " 연결"}
                >
                  <Brand engine={engine} size={21} />
                  {engines[engine][0]}
                  <ChevronRight size={15} />
                </button>
              ))}
            </div>
            <div className="home-demo">
              <div>
                <div className="demo-title">
                  <h2>개발용 데모</h2>
                  <button className="plain demo-help" onClick={prepareDemo}>
                    준비 방법
                  </button>
                </div>
                <p>
                  소스 코드와 Docker가 필요합니다.
                  <br />
                  연결 7개를 추가하고 MySQL의 <code>orders</code>를 엽니다.
                </p>
              </div>
              <button
                onClick={demo}
                title="데모 연결 7개를 등록하고 MySQL 주문 표 열기"
              >
                로컬 Docker 데모 열기
              </button>
            </div>
          </>
        ) : (
          <>
            {previous && paused?.object && (
              <div className="resume-object">
                <Brand engine={previous.engine} size={17} />
                <div>
                  <strong className="ell">
                    {previous.name} ·{" "}
                    {[paused.database, paused.object.schema, paused.object.name]
                      .filter(Boolean)
                      .join(".")}
                  </strong>
                  <p>이전 필터는 저장되지 않아 자동으로 조회하지 않았습니다.</p>
                </div>
                <button onClick={() => resume(paused)}>
                  필터 없이 첫 페이지 열기
                </button>
              </div>
            )}
            <div className="home-actions">
              <h2>새 콘솔 열기</h2>
              <small role="status">
                {query ? shown.length + " / " : ""}
                {profiles.length}개 연결
              </small>
              <span className="spacer" />
              <button className="plain" onClick={browse}>
                <Search size={14} /> 소스 및 객체 검색{" "}
                <kbd>{shortcut("⌘ K")}</kbd>
              </button>
            </div>
            {canFilter && (
              <div className="home-filter">
                <Search size={15} />
                <input
                  ref={field}
                  value={filter}
                  aria-label="연결 목록 필터"
                  placeholder="이름, 엔진, 호스트 또는 DB로 필터"
                  spellCheck={false}
                  onChange={(e) => updateFilter(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === "Escape") clearFilter();
                    if (e.key === "Enter" && shown.length === 1) open(shown[0]);
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      list.current?.querySelector("button")?.focus();
                    }
                  }}
                />
                {filter && (
                  <IconBtn title="필터 지우기" onClick={clearFilter}>
                    <X />
                  </IconBtn>
                )}
              </div>
            )}
            <div
              className="home-list"
              ref={list}
              style={
                canFilter
                  ? { height: Math.min(profiles.length, 9) * 48 }
                  : undefined
              }
              onKeyDown={(e) => {
                if (!(e.target instanceof HTMLButtonElement)) return;
                if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
                const target = e.target;
                switch (e.key) {
                  case "ArrowUp":
                  case "ArrowDown": {
                    const previous = e.key === "ArrowUp";
                    const next = previous
                      ? target.previousElementSibling
                      : target.nextElementSibling;
                    if (next instanceof HTMLButtonElement) next.focus();
                    else if (previous) field.current?.focus();
                    break;
                  }
                  case "Home":
                    list.current?.querySelector("button")?.focus();
                    break;
                  case "End":
                    list.current
                      ?.querySelector<HTMLButtonElement>("button:last-child")
                      ?.focus();
                    break;
                  case "Escape":
                    field.current?.select();
                    break;
                  default:
                    return;
                }
                e.preventDefault();
              }}
            >
              {shown.map((p) => {
                const detail = endpoint(p);
                return (
                  <button
                    key={p.id}
                    onClick={() => open(p)}
                    title={p.name + " · " + detail}
                    aria-label={p.name + " 콘솔 열기"}
                  >
                    <Brand engine={p.engine} size={19} />
                    <span className="home-source">
                      <strong className="ell">
                        {p.name}
                        {p.color && <i style={{ backgroundColor: p.color }} />}
                      </strong>
                      <small className="ell">{detail}</small>
                    </span>
                    <small className="home-access">
                      {p.readOnly ? (
                        <>
                          <LockKeyhole size={12} /> 읽기 전용
                        </>
                      ) : (
                        "읽기 / 쓰기"
                      )}
                    </small>
                    <SquareTerminal size={16} />
                  </button>
                );
              })}
              {!shown.length && <p>조건에 맞는 연결이 없습니다.</p>}
            </div>
          </>
        )}
        <footer>
          <button className="plain" onClick={help}>
            <Keyboard size={16} /> 단축키 및 사용 가이드
          </button>
        </footer>
      </div>
    </section>
  );
}
