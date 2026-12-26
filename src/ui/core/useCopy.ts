// A button that copies: what became of the last click, shown on the button for a moment.

import { useEffect, useRef, useState } from "react";

import { copyText } from "./clipboard.ts";

const SHOWN_MS = 1500;
export const NOT_COPIED = "Could not copy";

/** `outcome`: `null` again after a moment. */
export function useCopy(text: string): { outcome: "copied" | "failed" | null; copy: () => void } {
  const [outcome, setOutcome] = useState<"copied" | "failed" | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async (): Promise<void> => {
    setOutcome((await copyText(text)) ? "copied" : "failed");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOutcome(null), SHOWN_MS);
  };
  return { outcome, copy: () => void copy() };
}

/** What the button says: `idle` until it is clicked. */
export const copyLabel = (outcome: "copied" | "failed" | null, idle: string): string => (outcome === null ? idle : outcome === "copied" ? "Copied" : NOT_COPIED);
