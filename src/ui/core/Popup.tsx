// A box over the page, under the element that opened it: a small form that is worked in until Esc or a click outside closes it. A list of
// things to pick is a `Menu`.

import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import menu from "./Menu.module.css";
import styles from "./Popup.module.css";

/** From the window's edges, and from the element. */
const EDGE = 8;
const GAP = 4;

export interface PopupProps {
  /** What opened it; it has the focus again afterwards. */
  anchor: HTMLElement;
  label: string;
  width: number;
  testId: string;
  onClose: () => void;
  /** The first field or button gets the focus, or the one with `data-first`. */
  children: ReactNode;
}

const FIELDS = "button, input, select, textarea, a[href]";

export function Popup({ anchor, label, width, testId, onClose, children }: PopupProps): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  /** It stays where it opened, though the words that opened it may grow and shrink with what is done in it. */
  const opened = useRef<{ left: number; above: boolean } | null>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const close = (): void => {
    onClose();
    anchor.focus();
  };

  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return;
    const place = (): void => {
      const from = anchor.getBoundingClientRect();
      const { offsetWidth, offsetHeight } = element;
      const right = window.innerWidth - EDGE;
      const under = from.bottom + GAP;
      const over = from.top - GAP - offsetHeight;
      opened.current ??= {
        left: from.left + offsetWidth > right ? Math.min(from.right, right) - offsetWidth : from.left,
        above: under + offsetHeight > window.innerHeight - EDGE && over >= EDGE,
      };
      const left = Math.max(EDGE, Math.min(opened.current.left, right - offsetWidth));
      const top = Math.max(EDGE, opened.current.above ? over : Math.min(under, window.innerHeight - EDGE - offsetHeight));
      setAt((was) => (was?.left === left && was.top === top ? was : { left, top }));
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(element);
    window.addEventListener("resize", place);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [anchor]);

  const placed = at !== null;
  useLayoutEffect(() => {
    if (placed) (box.current?.querySelector<HTMLElement>("[data-first]") ?? box.current?.querySelector<HTMLElement>(FIELDS))?.focus();
  }, [placed]);

  // Heard by the window: a button that turns itself off loses the focus, and the keys no longer come from within the box.
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        // Within the box its content is asked first: a field that closes on Esc keeps the key to itself.
        if (event.target instanceof Node && box.current?.contains(event.target) === true) return;
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab" || box.current === null) return;
      const fields = [...box.current.querySelectorAll<HTMLElement>(FIELDS)].filter((field) => field.tabIndex >= 0 && !field.matches(":disabled"));
      const outside = !box.current.contains(document.activeElement);
      if (!outside && document.activeElement !== (event.shiftKey ? fields[0] : fields.at(-1))) return;
      event.preventDefault();
      (event.shiftKey ? fields.at(-1) : fields[0])?.focus();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  return (
    <>
      <div
        className={menu.scrim}
        data-testid={`${testId}-scrim`}
        onMouseDown={(event) => {
          event.preventDefault();
          close();
        }}
      />
      <div
        ref={box}
        className={styles.popup}
        role="dialog"
        aria-label={label}
        data-testid={testId}
        style={{ width, ...(at ?? { visibility: "hidden", left: 0, top: 0 }) }}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          close();
        }}
      >
        {children}
      </div>
    </>
  );
}
