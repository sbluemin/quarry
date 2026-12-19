import {
  useLayoutEffect,
  useRef,
  type ReactNode,
  type ComponentProps,
  type KeyboardEventHandler,
  type ButtonHTMLAttributes,
} from "react";
import { AlertCircle, DatabaseZap, LoaderCircle, X } from "lucide-react";
import { engines, type Engine } from "./core";
import mysql from "simple-icons/icons/mysql.svg";
import maria from "simple-icons/icons/mariadb.svg";
import postgresql from "simple-icons/icons/postgresql.svg";
import mongo from "simple-icons/icons/mongodb.svg";
import redis from "simple-icons/icons/redis.svg";

export function Brand({
  engine,
  size = 20,
}: {
  engine: Engine;
  size?: number;
}) {
  const brand = engine === "redisCluster" ? "redis" : engine;
  const color = "var(--brand-" + brand + ", " + engines[engine][2] + ")";
  if (engine === "sqlserver") return <DatabaseZap size={size} color={color} />;
  const img = {
    mysql,
    postgresql,
    mariadb: maria,
    mongodb: mongo,
    redis,
    redisCluster: redis,
  }[engine];
  return (
    <span
      className="brand"
      style={{
        background: color,
        width: size,
        height: size,
        maskImage: "url(" + JSON.stringify(img) + ")",
      }}
    />
  );
}
export function IconBtn({
  children,
  title,
  className = "",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { title: string }) {
  return (
    <button
      title={title}
      aria-label={title}
      className={"iconbtn " + className}
      {...rest}
    >
      {children}
    </button>
  );
}
export function Spinner() {
  return <LoaderCircle className="spin" size={16} />;
}
// A pasted value can be a complete document. WebView2 spell checking that
// much text is expensive, and the data must remain literal.
export function ValueSearchInput(props: ComponentProps<"input">) {
  return (
    <input
      {...props}
      className="value-search-input"
      spellCheck={false}
      onInput={({ currentTarget: input, nativeEvent }) => {
        if ((nativeEvent as InputEvent).isComposing) return;
        // A new hit count can change the available width. Input also fires
        // when the user replaces a selected query with the same text.
        requestAnimationFrame(() => {
          if (
            input === document.activeElement &&
            input.value &&
            input.selectionStart === input.value.length
          )
            input.scrollLeft = input.scrollWidth;
        });
      }}
    />
  );
}
export function ErrorBox({ error }: { error: string }) {
  return error ? (
    <div role="alert" className="error">
      <AlertCircle size={16} />
      <span>{error}</span>
    </div>
  ) : null;
}
export function Modal({
  title,
  icon,
  close,
  children,
  wide = false,
  locked = false,
  onKeyDown,
}: {
  title: string;
  icon?: ReactNode;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
  locked?: boolean;
  onKeyDown?: KeyboardEventHandler<HTMLDialogElement>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onKeyDown={onKeyDown}
      onCancel={(e) => {
        e.preventDefault();
        if (!locked) close();
      }}
      className={wide ? "wide" : ""}
    >
      <header>
        <h2>
          {icon}
          {title}
        </h2>
        <IconBtn title="닫기" onClick={close} disabled={locked}>
          <X />
        </IconBtn>
      </header>
      {children}
    </dialog>
  );
}
export function Confirm({
  title,
  body,
  action = "실행",
  onCancel,
  onOk,
}: {
  title: string;
  body: ReactNode;
  action?: string;
  onCancel: () => void;
  onOk: () => void;
}) {
  return (
    <Modal title={title} close={onCancel}>
      <section className="modalbody">{body}</section>
      <footer>
        <button onClick={onCancel}>취소</button>
        <button className="danger" onClick={onOk}>
          {action}
        </button>
      </footer>
    </Modal>
  );
}
