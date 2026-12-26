import { useEffect, useRef, useState } from "react";

import { usePageShown } from "../../core/page.ts";

const hasFiles = (event: DragEvent): boolean => event.dataTransfer?.types.includes("Files") === true;

/** Files dropped anywhere on the page go to `take`. True while some are held over it. */
export function useDroppedFiles(take: (files: File[]) => void): boolean {
  const isShown = usePageShown();
  const [over, setOver] = useState(false);
  const taking = useRef(take);
  useEffect(() => {
    taking.current = take;
  });
  useEffect(() => {
    if (!isShown) return;
    // Each element under the pointer is entered before the one before it is left.
    let depth = 0;
    const enter = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      depth += 1;
      setOver(true);
    };
    const leave = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    // Without this the browser opens the file in place of the page.
    const hold = (event: DragEvent): void => {
      if (hasFiles(event)) event.preventDefault();
    };
    const drop = (event: DragEvent): void => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setOver(false);
      taking.current([...(event.dataTransfer?.files ?? [])]);
    };
    const all = { dragenter: enter, dragleave: leave, dragover: hold, drop } as const;
    for (const [name, on] of Object.entries(all)) window.addEventListener(name as "drop", on);
    return () => {
      for (const [name, on] of Object.entries(all)) window.removeEventListener(name as "drop", on);
    };
  }, [isShown]);
  return over;
}
