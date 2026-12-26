import { useMemo } from "react";

/** `params` as one object while they say the same, so that params made anew on every render are one question. Only what JSON can hold. */
export function useSame<T extends object | null>(params: T): T {
  const text = JSON.stringify(params);
  return useMemo(() => JSON.parse(text) as T, [text]);
}
