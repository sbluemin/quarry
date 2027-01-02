import { invoke } from "@tauri-apps/api/core";
import {
  Braces,
  Check,
  CodeXml,
  Copy,
  FileCode2,
  MessageSquare,
  Network,
  ShieldAlert,
  SquareTerminal,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import mcp from "simple-icons/icons/modelcontextprotocol.svg";
import { platform, shortcut } from "./platform";
import { ErrorBox, IconBtn, Modal, Spinner } from "./ui";
import "./assist/highlight.css";
import "./mcp.css";
import { LanGuide, type Listening } from "./LanGuide";

export function McpIcon() {
  return (
    <span
      className="brand mcp-icon"
      aria-hidden="true"
      style={{ maskImage: "url(" + JSON.stringify(mcp) + ")" }}
    />
  );
}

type Server = { command: string; args: string[] };
const windows = platform === "windows";
const clients = [
  {
    id: "codex",
    label: "Codex",
    icon: SquareTerminal,
    path: windows
      ? "%USERPROFILE%\\.codex\\config.toml"
      : "~/.codex/config.toml",
    next: "Codex를 다시 시작하고 새 대화에서 확인하세요",
  },
  {
    id: "vscode",
    label: "VS Code",
    icon: CodeXml,
    path: windows ? ".vscode\\mcp.json" : ".vscode/mcp.json",
    next: "VS Code에서 quarry 서버를 시작하고 채팅에서 확인하세요",
  },
  {
    id: "json",
    label: "기타 (JSON)",
    icon: Braces,
    path: "",
    next: "AI 도구를 다시 시작하고 새 대화에서 확인하세요",
  },
  { id: "lan", label: "다른 기기", icon: Network, path: "", next: "" },
] as const;
type Client = (typeof clients)[number];
const question =
  "Quarry에서 사용할 수 있는 DB 목록과 각 DB의 읽기 전용 여부를 알려줘.";

function serverGroup(client: Client["id"]) {
  return client === "vscode" ? "servers" : "mcpServers";
}

function configuration(
  client: Client["id"],
  server: Server,
  fragment: boolean,
) {
  if (client === "codex")
    return `[mcp_servers.quarry]
command = ${JSON.stringify(server.command)}
args = ${JSON.stringify(server.args)}`;

  // Keep short arrays inline. Serialize every value, including Windows paths.
  const settings = client === "vscode" ? { type: "stdio", ...server } : server;
  const fields = Object.entries(settings).map(
    ([key, value]) => `  ${JSON.stringify(key)}: ${JSON.stringify(value)}`,
  );
  const entry = `"quarry": {\n${fields.join(",\n")}\n}`;
  if (fragment) return entry;
  const group = serverGroup(client);
  return `{
  "${group}": {
${entry.replace(/^/gm, "    ")}
  }
}`;
}

// The generated subset has quoted strings, keys, a TOML table and punctuation.
// Preserve every character so native selection matches the clipboard text.
function highlight(line: string) {
  const parts = line.split(/("(?:[^"\\]|\\.)*"|[\w.]+|=)/u);
  return parts.map((part, index) => {
    if (index % 2 === 0) return part;
    const token =
      part === "mcp_servers.quarry" || part === '"quarry"'
        ? "section"
        : part === "="
          ? "operator"
          : part.startsWith('"') &&
              !parts[index + 1].trimStart().startsWith(":")
            ? "string"
            : "key";
    return (
      <span key={index} className={"mcp-" + token}>
        {part}
      </span>
    );
  });
}

export function McpDialog({
  close,
  control,
}: {
  close: () => void;
  control: { enabled: boolean; toggle: () => Promise<void> };
}) {
  const [changing, setChanging] = useState(false);
  const [issue, setIssue] = useState("");
  const [server, setServer] = useState<Server>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [client, setClient] = useState<Client>(clients[0]);
  const [active, setActive] = useState<Listening | null>();
  const [statusError, setStatusError] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let live = true;
    const read = () =>
      invoke<Listening | null>("lan_status")
        .then((info) => {
          if (live) {
            setActive(info);
            setStatusError("");
          }
        })
        .catch((e) => {
          if (live) setStatusError(String(e));
        });
    read();
    const timer = window.setInterval(read, 3000);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [refresh]);
  const tabs = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tabs.current
      ?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
      ?.focus();
    setError("");
    invoke<Server>("mcp_config")
      .then(setServer)
      .catch((e) => setError(String(e)));
  }, [attempt]);
  return (
    <Modal title="MCP 연결 가이드" icon={<McpIcon />} wide close={close}>
      <section className="modalbody mcp">
        <div
          className="segments mcp-clients"
          ref={tabs}
          role="tablist"
          aria-label="AI 도구"
        >
          {clients.map((item, index) => (
            <button
              key={item.id}
              role="tab"
              id={"mcp-" + item.id}
              aria-controls="mcp-instructions"
              aria-selected={item === client}
              className={item === client ? "sel" : ""}
              tabIndex={item === client ? 0 : -1}
              onClick={() => setClient(item)}
              onKeyDown={(e) => {
                const last = clients.length - 1;
                const next =
                  e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? last
                      : e.key === "ArrowRight"
                        ? (index + 1) % clients.length
                        : e.key === "ArrowLeft"
                          ? (index + last) % clients.length
                          : -1;
                if (next < 0) return;
                e.preventDefault();
                setClient(clients[next]);
                tabs.current?.querySelectorAll("button")[next].focus();
              }}
            >
              <item.icon size={16} />
              {item.label}
              {item.id === "lan" && active && " · 켜짐"}
            </button>
          ))}
        </div>
        <div
          role="tabpanel"
          id="mcp-instructions"
          aria-labelledby={"mcp-" + client.id}
        >
          {client.id === "lan" ? (
            <>
              {statusError && <ErrorBox error={statusError} />}
              <LanGuide
                active={active}
                change={(info) => {
                  setActive(info);
                  setRefresh((n) => n + 1);
                }}
              />
            </>
          ) : server ? (
            <Instructions key={client.id} client={client} server={server} />
          ) : error ? (
            <div className="mcp-error">
              <ErrorBox error={error} />
              <button onClick={() => setAttempt((n) => n + 1)}>
                다시 시도
              </button>
            </div>
          ) : (
            <div className="mcp-loading" role="status">
              <Spinner />
              설정 불러오는 중
            </div>
          )}
        </div>
        {client.id !== "lan" && (
          <div className="window-access">
            <label>
              <input
                type="checkbox"
                role="switch"
                checked={control.enabled}
                disabled={changing}
                onChange={() => {
                  setChanging(true);
                  setIssue("");
                  control
                    .toggle()
                    .catch((e) => setIssue(String(e)))
                    .finally(() => setChanging(false));
                }}
              />{" "}
              이번 실행 동안 로컬 AI의 창 제어 허용
            </label>
            <small>탭 조작 · 쿼리 실행 · 셀 복사　Esc로 중단</small>
            {issue && <ErrorBox error={issue} />}
          </div>
        )}
        <div className="mcp-permissions">
          <ShieldAlert size={16} />
          <span>
            {client.id === "lan"
              ? "토큰을 가진 기기에서 저장된 모든 연결의 원문 데이터를 조회할 수 있습니다."
              : "Quarry를 닫아도 AI가 저장된 모든 연결에 접근할 수 있습니다."}{" "}
            쓰기 권한이 있으면 데이터와 DB 구조도 변경할 수 있습니다.
          </span>
        </div>
      </section>
    </Modal>
  );
}

type CopyTarget = "config" | "path" | "question";
function Instructions({ client, server }: { client: Client; server: Server }) {
  const preview = useRef<HTMLPreElement>(null);
  const path = useRef<HTMLElement>(null);
  const prompt = useRef<HTMLSpanElement>(null);
  const [fragment, setFragment] = useState(false);
  const [copied, setCopied] = useState<CopyTarget>();
  const [manual, setManual] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(undefined), 2200);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const isToml = client.id === "codex";
  const group = serverGroup(client.id);
  const text = configuration(client.id, server, fragment);
  const lines = text.split("\n");
  async function copy(target: CopyTarget) {
    const el = { config: preview, path, question: prompt }[target].current;
    if (!el) return;
    setManual(false);
    setCopied(undefined);
    try {
      await navigator.clipboard.writeText(
        { config: text, path: client.path, question }[target],
      );
      if (!el.isConnected) return;
      setCopied(target);
    } catch {
      if (!el.isConnected) return;
      el.focus({ preventScroll: true });
      window.getSelection()?.selectAllChildren(el);
      setManual(true);
    }
  }
  return (
    <>
      <div className="mcp-step">
        <h3>
          <span>1</span>
          {fragment ? (
            <>{group} 안에 아래 항목을 추가하세요</>
          ) : isToml ? (
            "파일 끝에 아래 설정을 붙여넣고 저장하세요"
          ) : client.id === "vscode" ? (
            "프로젝트에 아래 파일을 만들고 설정을 저장하세요"
          ) : (
            "새 설정 파일에 아래 내용을 저장하세요"
          )}
        </h3>
        {!isToml && (
          <label>
            <input
              type="checkbox"
              checked={fragment}
              onChange={(e) => {
                setFragment(e.target.checked);
                setCopied(undefined);
                setManual(false);
              }}
            />
            기존 {group}에 추가
          </label>
        )}
      </div>
      <div className="mcp-config">
        <div className="mcp-file">
          <FileCode2 size={16} />
          {client.path ? (
            <>
              <code ref={path} tabIndex={-1}>
                {client.path}
              </code>
              <IconBtn
                title={copied === "path" ? "경로 복사됨" : "파일 경로 복사"}
                onClick={() => copy("path")}
              >
                {copied === "path" ? <Check /> : <Copy />}
              </IconBtn>
            </>
          ) : (
            <span>AI 도구의 MCP 설정 파일</span>
          )}
          <span className="spacer" />
          <small>{isToml ? "TOML" : "JSON"}</small>
          <button className="primary" onClick={() => copy("config")}>
            {copied === "config" ? (
              <>
                <Check size={14} />
                복사됨
              </>
            ) : (
              <>
                <Copy size={14} />
                설정 복사
              </>
            )}
          </button>
        </div>
        <div className="mcp-source">
          <span className="mcp-gutter" aria-hidden="true">
            {lines.map((_, i) => i + 1).join("\n")}
          </span>
          <pre
            key={text}
            tabIndex={0}
            role="region"
            aria-label="설정 미리보기"
            ref={preview}
          >
            {lines.map((line, i) => (
              <span key={i}>
                {i > 0 ? "\n" : ""}
                {highlight(line)}
              </span>
            ))}
          </pre>
        </div>
      </div>
      {fragment && (
        <p className="mcp-merge">
          기존 항목과 쉼표로 구분하세요. 이미 quarry가 있으면 해당 항목만
          교체하세요.
        </p>
      )}
      <div className="mcp-step">
        <h3>
          <span>2</span>
          {client.next}
        </h3>
      </div>
      <div className="mcp-question">
        <MessageSquare size={15} />
        <span ref={prompt} tabIndex={-1}>
          {question}
        </span>
        <button className="plain" onClick={() => copy("question")}>
          {copied === "question" ? (
            <>
              <Check size={14} />
              복사됨
            </>
          ) : (
            <>
              <Copy size={14} />
              질문 복사
            </>
          )}
        </button>
      </div>
      <div role="status" className={manual ? "mcp-manual" : "mcp-live"}>
        {manual
          ? `선택한 내용을 ${shortcut("⌘C")}로 복사하세요.`
          : copied === "config"
            ? "설정을 복사했습니다."
            : copied === "path"
              ? "경로를 복사했습니다."
              : copied === "question"
                ? "질문을 복사했습니다."
                : ""}
      </div>
    </>
  );
}
