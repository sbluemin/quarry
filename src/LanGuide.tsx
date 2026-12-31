import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { ErrorBox } from "./ui";
import client from "./lan-client.mjs?raw";

type Network = {
  name: string;
  ip: string;
  prefix: number;
  index: number | null;
};
export type Listening = { network: Network; url: string; pem: string };

export function LanGuide({
  active,
  change,
}: {
  active: Listening | null | undefined;
  change: (info: Listening | null) => void;
}) {
  const [networks, setNetworks] = useState<Network[]>([]);
  const [selected, select] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let live = true;
    if (active === null) {
      invoke<Network[]>("lan_networks")
        .then((items) => {
          if (!live) return;
          setNetworks(items);
          select(items.length === 1 ? "0" : "");
        })
        .catch((e) => {
          if (live) setError(String(e));
        });
    }
    return () => {
      live = false;
    };
  }, [active === null, attempt]);
  async function toggle() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      if (active) {
        await invoke("lan_stop");
        change(null);
      } else
        change(
          await invoke<Listening>("lan_start", {
            network: networks[Number(selected)],
          }),
        );
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function copy(label: string, text?: string) {
    setMessage("");
    setError("");
    try {
      if (text !== undefined) await navigator.clipboard.writeText(text);
      else {
        // Start the clipboard operation during the click for WebKit. Resolve
        // the secret from native state without rendering or caching it.
        const token = invoke<string | null>("lan_token").then((value) => {
          if (!value) throw new Error("연결이 종료되었습니다.");
          return new Blob([value], { type: "text/plain" });
        });
        await navigator.clipboard.write([
          new ClipboardItem({ "text/plain": token }),
        ]);
      }
      setMessage(label + " 복사됨");
    } catch {
      setError("복사하지 못했습니다. 연결 상태와 클립보드 권한을 확인하세요.");
    }
  }
  const label = (n: Network) => n.name + " · " + n.ip + "/" + n.prefix;
  return (
    <div className="lan-guide">
      <div className="mcp-step">
        <h3>
          같은 네트워크 ·{" "}
          {active ? "연결 대기 중" : active === null ? "꺼짐" : "확인 중"}
        </h3>
        <small role="status">{message || "Streamable HTTP · HTTPS"}</small>
      </div>
      <div className="mcp-question">
        {active ? (
          <code>{label(active.network)}</code>
        ) : (
          <>
            <select
              aria-label="로컬 네트워크"
              disabled={busy}
              value={selected}
              onChange={(e) => select(e.target.value)}
            >
              <option value="">
                {networks.length
                  ? "사용할 네트워크 선택"
                  : "사용 가능한 사설 IPv4 네트워크 없음"}
              </option>
              {networks.map((n, i) => (
                <option key={i} value={i}>
                  {label(n)}
                </option>
              ))}
            </select>
            <button
              disabled={busy}
              onClick={() => {
                setError("");
                retry((n) => n + 1);
              }}
            >
              새로고침
            </button>
          </>
        )}
        <button
          className={active ? "" : "primary"}
          disabled={busy || (!active && (!selected || active !== null))}
          onClick={toggle}
        >
          {active ? "끄기" : "켜기"}
        </button>
      </div>
      {active ? (
        <>
          <div className="mcp-step">
            <h3>
              <span>1</span>다른 기기의 MCP 클라이언트에 등록하세요
            </h3>
          </div>
          <div className="mcp-question">
            <code>{active.url}</code>
            <button onClick={() => copy("주소", active.url)}>주소 복사</button>
            <button onClick={() => copy("인증서", active.pem)}>
              인증서 복사
            </button>
            <button onClick={() => copy("토큰")}>토큰 복사</button>
          </div>
          <p>
            안전한 경로로 인증서를 전달해 <code>quarry.pem</code>으로 저장하고
            이 클라이언트에서만 신뢰하세요. 토큰은 별도로 전달해{" "}
            <code>Authorization: Bearer &lt;토큰&gt;</code>으로 설정하세요.
          </p>
          <div className="mcp-step">
            <h3>
              <span>2</span>Node.js 26에서 연결 확인
            </h3>
            <button
              onClick={() =>
                copy("예제", client.replace("QUARRY_URL", active.url))
              }
            >
              예제 복사
            </button>
          </div>
          <p>
            예제를 <code>check.mjs</code>로 저장하고 아래 패키지를 설치하세요.
            환경 변수 <code>QUARRY_TOKEN</code>에 토큰을,{" "}
            <code>NODE_EXTRA_CA_CERTS</code>에 인증서 절대 경로를 지정한 뒤
            실행하세요.
          </p>
          <div className="mcp-question">
            <code>
              npm install @modelcontextprotocol/client@2.5.0
              <br />
              node check.mjs
            </code>
          </div>
        </>
      ) : (
        <p>
          신뢰하는 네트워크에서만 켜세요. 선택한 주소의 같은 서브넷에서 인증서와
          토큰으로 연결할 수 있습니다. 포트 전달이나 외부 공개는 지원하지
          않습니다.
        </p>
      )}
      {error && <ErrorBox error={error} />}
      <p>
        끄거나 앱을 종료하면 연결이 끊깁니다. 다시 켜면 주소와 인증서, 토큰을
        새로 설정하세요.
      </p>
    </div>
  );
}
