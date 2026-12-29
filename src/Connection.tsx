import { connectionIssue } from "./connection-error";
import { credentialStore } from "./platform";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  Check,
  CircleCheck,
  Eye,
  EyeOff,
  LockKeyhole,
  PencilLine,
  PlugZap,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import {
  api,
  engines,
  initialProfile,
  redis,
  type Profile,
  type Engine,
} from "./core";
import { Brand, Confirm, ErrorBox, IconBtn, Modal, Spinner } from "./ui";
import type { Section } from "./sections";
import "./connection.css";

const palette = [
  ["#109484", "청록"],
  ["#3377cd", "파랑"],
  ["#795bd7", "보라"],
  ["#be5093", "분홍"],
  ["#d64d47", "빨강"],
  ["#cc7d15", "주황"],
  ["#60768c", "회색"],
];
// Engine changes also reset credentials, so require explicit activation.
// Color changes are reversible and can follow the arrow keys immediately.
function moveChoice(event: KeyboardEvent<HTMLDivElement>, select = false) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const items = Array.from(
    event.currentTarget.querySelectorAll("button:enabled"),
  );
  const index = items.indexOf(event.target as HTMLButtonElement);
  if (index < 0) return;
  const last = items.length - 1;
  let next;
  switch (event.key) {
    case "ArrowRight":
    case "ArrowDown":
      next = index === last ? 0 : index + 1;
      break;
    case "ArrowLeft":
    case "ArrowUp":
      next = index === 0 ? last : index - 1;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = last;
      break;
    default:
      return;
  }
  event.preventDefault();
  event.stopPropagation();
  const button = items[next] as HTMLButtonElement;
  button.focus();
  if (select) button.click();
}

const endpointFields = [
  "engine",
  "host",
  "port",
  "username",
  "tls",
  "trustCert",
  "authSource",
] as const;

type Props = {
  initial: Profile;
  sections: Section[];
  sectionId: string;
  hasDrafts?: boolean;
  close: () => void;
  saved: (p: Profile, sectionId: string) => void;
  removed: (id: string) => void;
};

const protectDrafts =
  "이 연결에 저장하지 않은 쿼리가 있습니다. 접속 대상 변경이나 연결 삭제 전에 쿼리를 저장하거나 탭을 닫으세요.";

type InvalidField =
  "name" | "host" | "port" | "database" | "password" | "username";

function connectionError(message: string) {
  const issue = connectionIssue(message);
  return issue.hint ? issue.hint + "\n" + issue.message : issue.message;
}

export function Connection({
  initial,
  sectionId,
  sections,
  hasDrafts,
  close,
  saved,
  removed,
}: Props) {
  const form = useRef<HTMLFormElement>(null);
  const name = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState(initial);
  const [engineStop, setEngineStop] = useState(initial.engine);
  const [section, setSection] = useState(sectionId);
  const [password, setPassword] = useState("");
  const [clear, setClear] = useState(false);
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState<"test" | "save" | "delete" | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [invalid, setInvalid] = useState<InvalidField>();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [discard, setDiscard] = useState(false);
  const edit = !!initial.id;
  const demo = initial.id.startsWith("demo-");
  const mongo = draft.engine === "mongodb";
  const isRedis = redis(draft.engine);
  const cluster = draft.engine === "redisCluster";
  const address = draft.host.trim();
  const defaultName =
    engines[draft.engine][0] +
    (address && !/[\/@]/.test(address) ? " · " + address : "");
  const profile = {
    ...draft,
    name: draft.name.trim() || defaultName,
    host: draft.host.trim(),
    authSource: draft.authSource.trim() || "admin",
    database: draft.database.trim() || (isRedis ? "0" : ""),
  };
  const changed =
    edit && endpointFields.some((key) => initial[key] !== profile[key]);
  const changesTarget =
    edit && (changed || profile.database !== initial.database);
  const baseline = edit ? initial : initialProfile(draft.engine);
  const dirty =
    section !== sectionId ||
    !!password ||
    clear ||
    (Object.keys(initial) as (keyof Profile)[]).some(
      (key) => baseline[key] !== draft[key],
    );
  // null keeps the existing Keychain entry. An explicit empty string removes it.
  const secret = demo ? null : clear ? "" : password || null;

  useLayoutEffect(() => {
    name.current?.focus();
    name.current?.select();
  }, []);

  function update(values: Partial<Profile>) {
    setDraft({ ...draft, ...values });
    setInvalid(undefined);
    setError("");
    setSuccess("");
  }

  function dismiss() {
    if (busy && busy !== "test") return;
    if (dirty) setDiscard(true);
    else close();
  }

  function reset() {
    update(initial);
    setEngineStop(initial.engine);
    setSection(sectionId);
    setVisible(false);
    setPassword("");
    setClear(false);
  }

  function invalidField(name: InvalidField, message: string) {
    setInvalid(name);
    setError(message);
    form.current
      ?.querySelector<HTMLInputElement>('[name="' + name + '"]')
      ?.focus();
  }

  function field(name: InvalidField) {
    return {
      name,
      "aria-invalid": invalid === name,
      "aria-describedby": invalid === name ? "connection-error" : undefined,
    };
  }

  function choose(engine: Engine) {
    if (engine === draft.engine) return;
    const defaults = initialProfile(engine);
    update({
      engine,
      port: defaults.port,
      database: defaults.database,
      username: defaults.username,
      authSource: defaults.authSource,
      tls: defaults.tls,
      trustCert: false,
    });
    setPassword("");
    setClear(false);
    setVisible(false);
  }

  async function submit(action: "test" | "save" | "delete") {
    if (busy) return;
    setError("");
    setSuccess("");
    setConfirmDelete(false);
    if (
      hasDrafts &&
      (action === "delete" || (action === "save" && changesTarget))
    ) {
      setError(protectDrafts);
      return;
    }
    if (action !== "delete") {
      if (
        !address ||
        /[\s/\\@?#,;]/.test(address) ||
        /^[^:]*:[^:]*$|\]:/.test(address)
      )
        return invalidField(
          "host",
          "호스트에는 서버 주소만 입력하세요. 포트와 계정은 각각의 입력란에 적어 주세요.",
        );
      if (
        !Number.isInteger(profile.port) ||
        profile.port < 1 ||
        profile.port > 65535
      )
        return invalidField("port", "포트는 1~65535 사이의 정수로 입력하세요.");
      if (new TextEncoder().encode(profile.name).length > 256)
        return invalidField(
          "name",
          "연결 이름은 256바이트까지 입력할 수 있습니다.",
        );
      if (isRedis && !/^\d+$/.test(profile.database))
        return invalidField(
          "database",
          "Redis DB 번호는 0 이상의 정수로 입력하세요.",
        );
      if (mongo && password && !profile.username)
        return invalidField(
          "username",
          "비밀번호로 인증하려면 MongoDB 사용자 이름을 입력하세요.",
        );
      if (changed && secret === null)
        return invalidField(
          "password",
          "접속 정보가 변경됐습니다. 비밀번호를 새로 입력하거나 ‘비밀번호 없음’을 선택하세요.",
        );
    }
    setBusy(action);
    setVisible(false);
    try {
      if (action === "delete") {
        await api.remove(initial.id);
        removed(initial.id);
        return;
      }
      if (action === "test") {
        const result = await api.test(profile, secret);
        setSuccess(
          ["연결 성공", result.message, result.elapsedMs + " ms"]
            .filter(Boolean)
            .join(" · "),
        );
      } else {
        saved(await api.save(profile, secret), section);
      }
    } catch (err) {
      setError(action === "test" ? connectionError(String(err)) : String(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <Modal title={edit ? "연결 편집" : "새 연결"} wide close={dismiss}>
        <form
          className="connection"
          ref={form}
          data-unsaved={dirty}
          noValidate
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            void submit("save");
          }}
        >
          <section className="modalbody">
            <fieldset disabled={!!busy}>
              {demo ? (
                <div className="demo-engine">
                  <Brand engine={draft.engine} size={20} />
                  <strong>{engines[draft.engine][0]}</strong>
                  <span className="spacer" />
                  <LockKeyhole size={13} />
                  로컬 데모 · 주소와 인증 설정 고정
                </div>
              ) : (
                <div
                  className="engines"
                  role="group"
                  aria-label="데이터베이스 엔진"
                  onKeyDown={(event) => moveChoice(event)}
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget))
                      setEngineStop(draft.engine);
                  }}
                >
                  {(Object.keys(engines) as Engine[]).map((engine) => (
                    <button
                      type="button"
                      key={engine}
                      aria-pressed={draft.engine === engine}
                      tabIndex={engineStop === engine ? 0 : -1}
                      onFocus={() => setEngineStop(engine)}
                      onClick={(event) => {
                        event.currentTarget.focus({ preventScroll: true });
                        choose(engine);
                      }}
                    >
                      <Brand engine={engine} size={20} />
                      {engines[engine][0]}
                      {draft.engine === engine && (
                        <Check className="active-engine" size={13} />
                      )}
                    </button>
                  ))}
                </div>
              )}
              <div className="name-row">
                <label>
                  연결 이름
                  <input
                    {...field("name")}
                    ref={name}
                    value={draft.name}
                    placeholder={defaultName}
                    maxLength={80}
                    onChange={(e) => update({ name: e.target.value })}
                  />
                </label>
                <div
                  className="colors"
                  role="group"
                  aria-label="연결 색상"
                  onKeyDown={(event) => moveChoice(event, true)}
                >
                  <span>연결 색상</span>
                  <div>
                    {(palette.some(([hex]) => hex === initial.color)
                      ? palette
                      : [[initial.color, "기존 색상"], ...palette]
                    ).map(([hex, label]) => (
                      <button
                        type="button"
                        aria-label={label}
                        title={label}
                        key={hex}
                        aria-pressed={draft.color === hex}
                        tabIndex={draft.color === hex ? 0 : -1}
                        onClick={() => update({ color: hex })}
                        style={{ backgroundColor: hex }}
                      >
                        {draft.color === hex && (
                          <Check size={13} strokeWidth={3} />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {sections.length > 1 && (
                <label className="connection-section">
                  섹션
                  <select
                    value={section}
                    onChange={(e) => setSection(e.target.value)}
                  >
                    {sections.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="host-row">
                <label>
                  {cluster ? "시드 호스트" : "호스트"}
                  <input
                    {...field("host")}
                    required
                    disabled={demo}
                    spellCheck={false}
                    value={draft.host}
                    placeholder="127.0.0.1"
                    onPaste={(e) => {
                      const text = e.clipboardData.getData("text/plain").trim();
                      if (text.includes("://") || text.includes("@")) {
                        e.preventDefault();
                        update({ host: "" });
                        invalidField(
                          "host",
                          "접속 URI는 붙여넣을 수 없습니다. 호스트와 계정 정보를 나눠 입력하세요.",
                        );
                        return;
                      }
                      const parts =
                        /^(?:\[([\da-f:]+)\]|([\w.-]+)):(\d{1,5})$/i.exec(text);
                      if (parts) {
                        e.preventDefault();
                        update({
                          host: parts[1] || parts[2],
                          port: Number(parts[3]),
                        });
                      }
                    }}
                    onChange={(e) => update({ host: e.target.value })}
                  />
                </label>
                <label>
                  포트
                  <input
                    {...field("port")}
                    required
                    disabled={demo}
                    type="number"
                    min={1}
                    max={65535}
                    value={draft.port || ""}
                    onChange={(e) => update({ port: Number(e.target.value) })}
                  />
                </label>
                <label>
                  {isRedis ? "DB 번호" : "기본 데이터베이스"}
                  <input
                    {...field("database")}
                    disabled={cluster}
                    spellCheck={false}
                    value={draft.database}
                    type={isRedis ? "number" : "text"}
                    min={isRedis ? 0 : undefined}
                    placeholder={isRedis ? "0" : "선택 사항"}
                    onChange={(e) => update({ database: e.target.value })}
                  />
                </label>
              </div>
              <div className={"auth-row" + (mongo ? " mongo" : "")}>
                <label>
                  사용자 이름
                  <input
                    {...field("username")}
                    disabled={demo}
                    value={draft.username}
                    spellCheck={false}
                    placeholder={
                      isRedis
                        ? "ACL 사용자 (선택 사항)"
                        : mongo
                          ? "선택 사항"
                          : "사용자 이름"
                    }
                    onChange={(e) => update({ username: e.target.value })}
                  />
                </label>
                <div className="secret">
                  <div>
                    <label htmlFor="connection-password">비밀번호</label>
                    {edit && !demo && (
                      <label className="clear">
                        <input
                          type="checkbox"
                          checked={clear}
                          onChange={(e) => {
                            setClear(e.target.checked);
                            setVisible(false);
                            setPassword("");
                            update({});
                          }}
                        />
                        비밀번호 없음
                      </label>
                    )}
                  </div>
                  <div>
                    <input
                      {...field("password")}
                      disabled={demo || clear}
                      id="connection-password"
                      autoComplete="new-password"
                      value={password}
                      type={visible ? "text" : "password"}
                      placeholder={
                        demo
                          ? "데모 설정 사용"
                          : clear
                            ? "없음"
                            : changed
                              ? "다시 입력"
                              : edit
                                ? "비워 두면 기존 설정 유지"
                                : "선택 사항"
                      }
                      onChange={(e) => {
                        setPassword(e.target.value);
                        update({});
                      }}
                    />
                    {!demo && !clear && (
                      <IconBtn
                        type="button"
                        title={visible ? "비밀번호 숨기기" : "비밀번호 보기"}
                        onClick={() => setVisible(!visible)}
                      >
                        {visible ? <EyeOff /> : <Eye />}
                      </IconBtn>
                    )}
                  </div>
                </div>
                {mongo && (
                  <label>
                    인증 DB
                    <input
                      disabled={demo}
                      value={draft.authSource}
                      placeholder="admin"
                      spellCheck={false}
                      onChange={(e) => update({ authSource: e.target.value })}
                    />
                  </label>
                )}
              </div>
              {!demo && (
                <div className="hint">
                  <LockKeyhole size={14} />
                  {clear
                    ? `저장하면 이 연결의 비밀번호를 ${credentialStore}에서 삭제합니다.`
                    : changed && !password
                      ? "접속 대상이 바뀌었습니다. 비밀번호를 다시 입력하거나 ‘비밀번호 없음’을 선택하세요."
                      : `비밀번호를 ${credentialStore}에 저장합니다.`}
                </div>
              )}
              <div className="options">
                <label>
                  <input
                    type="checkbox"
                    checked={draft.readOnly}
                    onChange={(e) => update({ readOnly: e.target.checked })}
                  />
                  읽기 전용
                </label>
                <label>
                  <input
                    type="checkbox"
                    disabled={demo}
                    checked={draft.tls}
                    onChange={(e) =>
                      update({ tls: e.target.checked, trustCert: false })
                    }
                  />
                  TLS 사용
                </label>
                {draft.tls && (
                  <label title="신뢰할 수 있는 테스트 서버에만 사용하세요.">
                    <input
                      type="checkbox"
                      disabled={demo}
                      checked={draft.trustCert}
                      onChange={(e) => update({ trustCert: e.target.checked })}
                    />
                    서버 인증서 검증 생략
                  </label>
                )}
                <span className="spacer" />
                {!draft.readOnly && (
                  <span className="writable">
                    <PencilLine size={13} /> 데이터 변경 허용
                  </span>
                )}
              </div>
              {!demo && draft.tls && draft.trustCert && (
                <div className="hint caution">
                  <ShieldAlert size={15} />
                  서버의 신원을 확인하지 않습니다. 신뢰할 수 있는 테스트
                  서버에서만 사용하세요.
                </div>
              )}
            </fieldset>
          </section>
          <div className="connection-feedback" id="connection-error">
            {success && (
              <div className="success" role="status">
                <CircleCheck size={15} />
                {success}
              </div>
            )}
            <ErrorBox
              error={error || (hasDrafts && changesTarget ? protectDrafts : "")}
            />
          </div>
          <footer>
            {edit && (
              <IconBtn
                type="button"
                title="연결 삭제"
                disabled={!!busy}
                onClick={() =>
                  hasDrafts ? setError(protectDrafts) : setConfirmDelete(true)
                }
              >
                {busy === "delete" ? <Spinner /> : <Trash2 />}
              </IconBtn>
            )}
            <button
              type="button"
              className="test"
              disabled={!!busy}
              onClick={() => void submit("test")}
            >
              {busy === "test" ? <Spinner /> : <PlugZap size={15} />}
              {busy === "test" ? "연결 확인 중…" : "연결 테스트"}
            </button>
            {dirty && (
              <button
                type="button"
                className="plain reset"
                disabled={!!busy}
                onClick={reset}
              >
                <RotateCcw size={14} />
                원래대로
              </button>
            )}
            <button
              type="button"
              disabled={!!busy && busy !== "test"}
              onClick={dismiss}
            >
              취소
            </button>
            <button
              type="submit"
              className="primary"
              disabled={!!busy || (hasDrafts && changesTarget)}
            >
              {busy === "save" && <Spinner />}저장
            </button>
          </footer>
        </form>
      </Modal>
      {discard && (
        <Confirm
          title="연결 설정 닫기"
          action="변경 버리기"
          onCancel={() => setDiscard(false)}
          onOk={close}
          body="저장하지 않은 연결 설정이 있습니다. 변경 사항을 버리고 닫을까요?"
        />
      )}
      {confirmDelete && (
        <Confirm
          title="연결 삭제"
          action="삭제"
          onCancel={() => setConfirmDelete(false)}
          onOk={() => void submit("delete")}
          body={
            <>
              <strong>{initial.name}</strong> 연결을 삭제할까요? 이 기기에
              저장된 연결 정보, 비밀번호와 이 연결에 저장한 쿼리가 삭제됩니다.
              서버 데이터는 유지됩니다.
            </>
          }
        />
      )}
    </>
  );
}
