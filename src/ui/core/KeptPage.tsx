// A page that stays as it was left while a link leads away from it: rows unfolded, filters, what is typed, the place scrolled to. It keeps
// running in an element of its own, which is taken off the document while another page shows and put back when the user steps back.
// Off the document it has no size, no focus and no part in `document`; what it hears from the window it turns off by `usePageShown`.

import { useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { createPortal } from "react-dom";

import styles from "./KeptPage.module.css";
import { PageShown } from "./page.ts";

export function KeptPage({ shown, children }: { shown: boolean; children: ReactNode }): ReactElement {
  const [box] = useState(() => {
    const element = document.createElement("div");
    element.className = styles.box ?? "";
    return element;
  });
  return (
    <>
      {/* First: the box is in the document before the page in it measures itself. */}
      <Slot box={box} shown={shown} />
      {createPortal(<PageShown.Provider value={shown}>{children}</PageShown.Provider>, box)}
    </>
  );
}

/** An element forgets where it was scrolled to when it leaves the document. */
interface Left {
  scrolled: readonly { element: Element; top: number; left: number }[];
  focused: HTMLElement | null;
}

function Slot({ box, shown }: { box: HTMLElement; shown: boolean }): ReactElement {
  const slot = useRef<HTMLDivElement>(null);
  const left = useRef<Left>({ scrolled: [], focused: null });
  useLayoutEffect(() => {
    const view = slot.current?.parentElement;
    if (!shown || view == null) return;
    slot.current?.append(box);
    view.scrollTo(0, 0);
    for (const { element, top, left: x } of left.current.scrolled) element.scrollTo({ top, left: x, behavior: "instant" });
    if (document.activeElement === document.body) left.current.focused?.focus({ preventScroll: true });
    return () => {
      const focused = document.activeElement;
      left.current = {
        scrolled: [view, ...box.querySelectorAll("*")].flatMap((element) => (element.scrollTop === 0 && element.scrollLeft === 0 ? [] : [{ element, top: element.scrollTop, left: element.scrollLeft }])),
        focused: focused instanceof HTMLElement && box.contains(focused) ? focused : null,
      };
      box.remove();
    };
  }, [box, shown]);
  return <div ref={slot} className={styles.box} />;
}
