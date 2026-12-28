// Pomade's theme for what CSS cannot colour by itself: a canvas, an image. All else takes the tokens, which `followTheme` (main.tsx) changes.

import { createContext, createElement, useContext, useMemo, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import type { HostClient, Theme, ThemeInfo } from "pomade-kit/sdk";

/** `info`: the theme itself; `null` in a Pomade that says only light or dark. Another object after each change, from one dark theme to another too. */
export type ThemeNow = { base: Theme; info: ThemeInfo | null };

const Now = createContext<ThemeNow>({ base: "light", info: null });
/** The theme the page has now: a component that uses it is drawn again on each change, when the page's colours are the new ones. */
export const useTheme = (): ThemeNow => useContext(Now);

export function ThemeOf({ host, children }: { host: HostClient; children: ReactNode }): ReactElement {
  const base = useSyncExternalStore(host.theme.onChange, host.theme.get);
  const info = useSyncExternalStore(host.theme.onChange, host.theme.info);
  return createElement(Now.Provider, { value: useMemo(() => ({ base, info }), [base, info]) }, children);
}
