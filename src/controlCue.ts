import "./control.css";

// Render independently of command completion. Resolve against the live layout
// on arrival so a removed control never produces a click at stale coordinates.
let stop: (() => void) | undefined;
export function beginCue() {
  stop?.();
  const frame = document.createElement("div");
  frame.className = "control-frame";
  frame.innerHTML =
    '<div role="status"></div><div class="control-pointer"><svg width="24" height="28" viewBox="0 0 24 28"><path d="M2 2L21 16L12 17L7 25Z" fill="currentColor" stroke="var(--panel)" stroke-width="2" stroke-linejoin="round"/></svg><b></b></div>';
  document.body.append(frame);
  const badge = frame.firstElementChild!,
    pointer = frame.lastElementChild as HTMLElement;
  pointer.style.visibility = "hidden";
  badge.textContent = "AI 제어 중　Esc 중단";
  const reduced =
    document.documentElement.dataset.motion === "reduced" ||
    matchMedia("(prefers-reduced-motion: reduce)").matches;
  const queue: {
    target: () => Element | null;
    label: string;
    input: boolean;
  }[] = [];
  let timer = 0,
    playing = false,
    end = "";
  const remove = () => {
    clearTimeout(timer);
    frame.remove();
    window.removeEventListener("keydown", takeover, true);
    window.removeEventListener("pointerdown", takeover, true);
  };
  stop = remove;
  function takeover() {
    if (end) remove();
  }
  window.addEventListener("keydown", takeover, true);
  window.addEventListener("pointerdown", takeover, true);
  function finish(label: string, immediate = false) {
    end = label;
    if (playing && !immediate) return;
    clearTimeout(timer);
    frame.classList.add("settled");
    pointer.hidden = true;
    badge.textContent = "AI 제어 " + label;
    timer = window.setTimeout(remove, 850);
  }
  function next() {
    playing = false;
    const cue = queue.shift();
    if (!cue) {
      if (end) finish(end);
      else pointer.style.visibility = "hidden";
      return;
    }
    const el = cue.target();
    const rect = el?.getBoundingClientRect();
    if (!el || !rect?.width || !rect.height) return next();
    const x =
      rect.left + (cue.input ? Math.min(44, rect.width / 2) : rect.width / 2);
    const y =
      rect.top + (cue.input ? Math.min(12, rect.height / 2) : rect.height / 2);
    if (!el.contains(document.elementFromPoint(x, y))) return next();
    pointer.style.visibility = "visible";
    playing = true;
    const duration = reduced ? 0 : queue.length > 3 ? 95 : 205;
    pointer.classList.remove("hit", "typing");
    pointer.style.setProperty("--time", duration + "ms");
    pointer.style.transform = "translate(" + x + "px," + y + "px)";
    pointer.classList.toggle("left", x > innerWidth - 130);
    pointer.lastElementChild!.textContent = cue.label;
    timer = window.setTimeout(() => {
      if (el.contains(document.elementFromPoint(x, y))) {
        pointer.classList.add("hit");
        if (cue.input) pointer.classList.add("typing");
      }
      timer = window.setTimeout(
        next,
        reduced ? 300 : queue.length > 3 ? 85 : cue.input ? 360 : 210,
      );
    }, duration);
  }
  pointer.getBoundingClientRect();
  return {
    show(target: () => Element | null, label: string, input = false) {
      if (reduced) queue.length = 0;
      if (queue.length >= 5) queue.splice(2, 1);
      queue.push({ target, label, input });
      if (!playing) {
        playing = true;
        timer = window.setTimeout(next, 16);
      }
    },
    finish,
  };
}
