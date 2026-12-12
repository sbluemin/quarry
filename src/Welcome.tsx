import { useRef, useState } from "react";
import {
  Boxes,
  DatabaseZap,
  Keyboard,
  LockKeyhole,
  Plus,
  Search,
  SquareTerminal,
  X,
} from "lucide-react";
import { engines, redis, type Engine, type Profile, type Target } from "./core";
import { Brand, IconBtn } from "./ui";
import logo from "./logo.svg";
import "./welcome.css";

type Props = {
  profiles: Profile[];
  connect: () => void;
  console: (target: Target) => void;
  demo: () => void;
  help: () => void;
  browse: () => void;
};

function endpoint(p: Profile) {
  const db = redis(p.engine) ? "DB " + (p.database || "0") : p.database;
  return [engines[p.engine][0], p.host + ":" + p.port, db]
    .filter(Boolean)
    .join("  ·  ");
}

export function Welcome({
  profiles,
  connect,
  console: openConsole,
  demo,
  help,
  browse,
}: Props) {
  const [filter, setFilter] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const firstRun = profiles.length === 0;
  const canFilter = profiles.length > 6;
  const query = canFilter ? filter.trim().toLowerCase() : "";
  const shown = query
    ? profiles.filter((p) =>
        (p.name + " " + endpoint(p)).toLowerCase().includes(query),
      )
    : profiles;
  const open = (p: Profile) => openConsole({ id: p.id, database: p.database });
  function clearFilter() {
    setFilter("");
    field.current?.focus();
  }

  return (
    <section aria-label="시작" className="quarry-home">
      <div className="home-content">
        <header>
          <img width={48} height={48} src={logo} alt="" />
          <div>
            <h1>Quarry</h1>
            <p>
              {firstRun
                ? "첫 데이터 소스를 연결하세요."
                : "데이터베이스 작업 공간"}
            </p>
          </div>
          <span className="spacer" />
          {!firstRun && (
            <button className="primary" onClick={connect} aria-label="새 연결">
              <Plus size={16} /> 새 연결 <kbd>⌘ N</kbd>
            </button>
          )}
        </header>

        {firstRun ? (
          <>
            <div className="home-start">
              <section>
                <h2>
                  <DatabaseZap size={18} /> 내 데이터베이스 연결
                </h2>
                <p>
                  호스트와 계정으로 연결합니다. 새 연결은 읽기 전용으로
                  시작합니다.
                </p>
                <button
                  className="primary"
                  onClick={connect}
                  aria-label="새 연결"
                >
                  <Plus size={16} /> 새 연결 <kbd>⌘ N</kbd>
                </button>
              </section>
              <section>
                <h2>
                  <Boxes size={18} /> 예제 데이터로 시작
                </h2>
                <p>로컬 DB 6개를 등록하고 MySQL 주문 테이블을 엽니다.</p>
                <button onClick={demo}>로컬 Docker 데모 열기</button>
              </section>
              <p>
                데모를 처음 준비하려면 프로젝트 폴더에서{" "}
                <code>npm run demo</code>를 실행하세요.
              </p>
            </div>
            <div className="home-engines" aria-label="지원 데이터베이스">
              {(Object.keys(engines) as Engine[]).map((engine) => (
                <span key={engine}>
                  <Brand engine={engine} size={17} />
                  {engines[engine][0]}
                </span>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="home-actions">
              <h2>새 콘솔 열기</h2>
              <small>
                {query ? shown.length + " / " : ""}
                {profiles.length}개 연결
              </small>
              <span className="spacer" />
              <button className="plain" onClick={browse}>
                <Search size={14} /> 소스 및 객체 검색 <kbd>⌘ K</kbd>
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
                  onChange={(e) => setFilter(e.target.value)}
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
              onKeyDown={(e) => {
                if (!(e.target instanceof HTMLButtonElement)) return;
                if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                e.preventDefault();
                const previous = e.key === "ArrowUp";
                const next = previous
                  ? e.target.previousElementSibling
                  : e.target.nextElementSibling;
                if (next instanceof HTMLButtonElement) next.focus();
                else if (previous) field.current?.focus();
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
                    <i style={{ backgroundColor: p.color }} />
                    <Brand engine={p.engine} size={19} />
                    <span className="home-source">
                      <strong className="ell">{p.name}</strong>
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
