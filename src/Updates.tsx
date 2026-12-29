import { useCallback, useEffect, useRef, useState } from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { ArrowUpRight, CircleCheck, CircleAlert, Download } from "lucide-react";
import { version } from "../package.json";
import { load, save } from "./core";
import logo from "./logo.svg";
import { Modal, Spinner } from "./ui";
import "./updates.css";

type Offer = { version: string; size: number };
type Check =
  | { status: "checking" | "current" }
  | { status: "available"; offer: Offer }
  | { status: "error"; reason: string };
type Progress =
  | { stage: "downloading"; percent: number }
  | { stage: "verifying" | "installing" | "cancelling" };

const interval = 12 * 60 * 60 * 1000;
const automaticKey = "updates.automatic";
const checkedKey = "updates.checked";

function describe(error: unknown) {
  switch (error) {
    case "limited":
      return "GitHub 요청 한도에 도달했습니다. 잠시 후 다시 확인해 주세요.";
    case "incomplete":
      return "이 기기용 업데이트를 준비 중입니다. 잠시 후 다시 확인해 주세요.";
    case "invalid":
      return "업데이트 파일을 검증할 수 없어 설치를 중단했습니다.";
    case "changed":
      return "최신 릴리스가 변경됐습니다. 새 버전을 다시 확인해 주세요.";
    case "busy":
      return "변경 사항을 저장하고 실행 중인 작업이 끝나면 다시 시도해 주세요.";
    case "inUse":
      return "이 설치본을 다른 프로세스가 사용 중입니다. 다른 Quarry 창을 닫고 다시 시도해 주세요.";
    case "unsupported":
      return "설치된 Quarry에서 업데이트하거나 GitHub에서 직접 받아 주세요.";
    case "install":
      return "설치하지 못했습니다. 설치 폴더의 쓰기 권한을 확인해 주세요.";
    default:
      return "GitHub에 연결할 수 없습니다. 네트워크 연결을 확인해 주세요.";
  }
}

export function useUpdates(ready: boolean) {
  const [automatic, setAutomatic] = useState(() => load(automaticKey, true));
  const [visible, setVisible] = useState(false);
  const [check, setCheck] = useState<Check>({ status: "checking" });
  const pending = useRef(false);
  const lastAttempt = useRef(0);
  const refresh = useCallback(async () => {
    if (pending.current) return;
    pending.current = true;
    lastAttempt.current = Date.now();
    setCheck({ status: "checking" });
    try {
      const offer = await invoke<Offer | null>("check_update");
      if (!offer) save(checkedKey, { version, time: Date.now() });
      setCheck(offer ? { status: "available", offer } : { status: "current" });
    } catch (e) {
      setCheck({ status: "error", reason: describe(e) });
    } finally {
      pending.current = false;
    }
  }, []);
  const offer = check.status === "available" ? check.offer : undefined;

  // An automatic check never opens a window or downloads a package. Skip
  // repeated launches after a successful check, but always allow manual checks.
  useEffect(() => {
    if (!isTauri() || !ready || !automatic || visible || offer) return;
    const last = load(checkedKey, { version: "", time: 0 });
    const elapsed =
      Date.now() -
      Math.max(lastAttempt.current, last.version === version ? last.time : 0);
    const delay =
      elapsed >= 0 && elapsed < interval
        ? Math.max(3000, interval - elapsed)
        : 3000;
    let timer: number;
    const checkLater = () => {
      void refresh();
      timer = window.setTimeout(checkLater, interval);
    };
    timer = window.setTimeout(checkLater, delay);
    return () => clearTimeout(timer);
  }, [ready, automatic, visible, offer, refresh]);

  return {
    automatic,
    toggle: () => {
      save(automaticKey, !automatic);
      setAutomatic(!automatic);
    },
    visible,
    open: () => {
      setVisible(true);
      if (!offer) void refresh();
    },
    close: () => setVisible(false),
    check,
    offer,
    refresh,
    fail: (e: unknown) => setCheck({ status: "error", reason: describe(e) }),
  };
}

function summary(
  check: Check,
  progress: Progress | undefined,
  dirty: boolean,
  busy: boolean,
) {
  if (check.status === "error")
    return ["업데이트를 완료할 수 없습니다", check.reason];
  if (check.status !== "available")
    return [
      check.status === "checking" ? "업데이트 확인 중" : "최신 버전입니다",
      "Quarry " + version,
    ];
  const offer = check.offer;
  const size = (offer.size / 1048576).toFixed(1) + " MB";
  if (progress) {
    const detail = "Quarry " + offer.version + " · " + size;
    switch (progress.stage) {
      case "downloading":
        return ["다운로드 중 · " + progress.percent + "%", detail];
      case "cancelling":
        return ["다운로드 취소 중", detail];
      case "verifying":
        return ["서명 확인 중", detail];
      case "installing":
        return ["설치 후 다시 시작하는 중", detail];
    }
  }
  const title = "Quarry " + offer.version + " 업데이트";
  if (dirty) return [title, "저장하지 않은 변경 사항을 먼저 정리해 주세요."];
  if (busy) return [title, "실행 중인 작업이 끝나면 업데이트할 수 있습니다."];
  return [title, "현재 " + version + " · " + size + " · 설치 시 이 앱의 MCP 연결이 모두 끊어집니다."];
}

export function UpdateDialog({
  updates,
  dirty,
  busy,
}: {
  updates: ReturnType<typeof useUpdates>;
  dirty: boolean;
  busy: boolean;
}) {
  const { check, offer, close } = updates;
  const [progress, setProgress] = useState<Progress>();
  const [linkError, setLinkError] = useState(false);
  const blocked = dirty || busy;
  const install = async () => {
    if (!offer || progress || blocked) return;
    setProgress({ stage: "downloading", percent: 0 });
    try {
      const channel = new Channel<Progress>((next) => {
        setProgress((previous) =>
          !previous ||
          (previous.stage === "cancelling" && next.stage !== "installing")
            ? previous
            : next,
        );
      });
      await invoke("install_update", {
        version: offer.version,
        progress: channel,
      });
    } catch (error) {
      setProgress(undefined);
      if (error !== "cancelled") updates.fail(error);
    }
  };
  const cancel = () => {
    if (progress?.stage !== "downloading") return;
    setProgress({ stage: "cancelling" });
    void invoke("cancel_update").catch(() => setProgress(progress));
  };
  const checking = check.status === "checking";
  const failed = check.status === "error";
  const [headline, detail] = summary(check, progress, dirty, busy);
  return (
    <Modal
      title="소프트웨어 업데이트"
      close={progress ? cancel : close}
      locked={!!progress && progress.stage !== "downloading"}
    >
      <section className="modalbody software-update">
        <div className="update-summary">
          <img src={logo} width="44" height="44" alt="" draggable={false} />
          <div role="status">
            <h3>
              {checking || progress ? (
                <Spinner />
              ) : failed ? (
                <CircleAlert size={16} />
              ) : (
                !offer && <CircleCheck size={16} />
              )}
              {headline}
            </h3>
            <span>{detail}</span>
          </div>
        </div>
        {progress ? (
          <progress
            aria-label="업데이트 다운로드"
            max={100}
            value={
              progress.stage === "downloading" ? progress.percent : undefined
            }
          />
        ) : (
          <label>
            <input
              type="checkbox"
              checked={updates.automatic}
              onChange={updates.toggle}
            />
            새 버전 자동 확인
          </label>
        )}
        {linkError && (
          <p role="alert">
            브라우저에서 github.com/sbluemin/quarry/releases/latest를 열어
            주세요.
          </p>
        )}
      </section>
      <footer className="update-actions">
        {!progress && (
          <>
            <button
              className="plain"
              onClick={() =>
                void invoke("open_release").catch(() => setLinkError(true))
              }
            >
              GitHub 릴리스 <ArrowUpRight size={14} />
            </button>
            <span className="spacer" />
          </>
        )}
        {progress ? (
          <button disabled={progress.stage !== "downloading"} onClick={cancel}>
            {progress.stage === "installing"
              ? "설치 중"
              : progress.stage === "verifying"
                ? "검증 중"
                : "다운로드 취소"}
          </button>
        ) : offer ? (
          <>
            <button onClick={close}>나중에</button>
            <button className="primary" disabled={blocked} onClick={install}>
              <Download size={15} />
              업데이트 후 다시 시작
            </button>
          </>
        ) : failed ? (
          <button className="primary" onClick={updates.refresh}>
            다시 확인
          </button>
        ) : (
          <button className={checking ? "" : "primary"} onClick={close}>
            {checking ? "닫기" : "확인"}
          </button>
        )}
      </footer>
    </Modal>
  );
}
