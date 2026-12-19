import { useLayoutEffect, useRef } from "react";

// A hit count or clear button can shrink the input after the browser has
// revealed its caret. Don't disturb a selection or an edit in the middle.
export function useSearchInput(value: string) {
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const el = input.current;
    if (
      value &&
      el &&
      el === document.activeElement &&
      el.selectionStart === value.length
    )
      el.scrollLeft = el.scrollWidth;
  }, [value]);
  return input;
}
