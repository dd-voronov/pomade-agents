import { useLayoutEffect, useRef, type FocusEvent, type RefObject } from "react";

/** The focus stays with its row when the row goes to another group, or its button goes: rows have `data-row`, and what takes the focus in one `data-row-main`. */
export function useKeptFocus(list: RefObject<HTMLElement | null>): { onFocus: (event: FocusEvent) => void; onBlur: (event: FocusEvent) => void } {
  const held = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (held.current === null || (document.activeElement !== null && document.activeElement !== document.body)) return;
    const row = [...(list.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])].find((one) => one.dataset.row === held.current);
    row?.querySelector<HTMLElement>("[data-row-main]")?.focus({ preventScroll: true });
  });
  return {
    onFocus: ({ target }) => {
      held.current = target.closest<HTMLElement>("[data-row]")?.dataset.row ?? null;
    },
    onBlur: ({ target }) => {
      // An element that was taken out, or turned off, did not lose the focus by the user's will.
      if (target.isConnected && !target.matches(":disabled")) held.current = null;
    },
  };
}
