import { createContext, useContext } from "react";
import type { HostClient } from "pomade-kit/sdk";

/** What every page of the wide tab gets. Its target is in the route (`analysisPageOf`, `sessionOf`); `navigate` changes it. */
export interface PageProps {
  host: HostClient;
  route: string;
  navigate: (route: string) => void;
}

export const PageShown = createContext(true);

/** False while the page is kept for the way back (`KeptPage.tsx`): keys and files that reach the window are not for it. */
export const usePageShown = (): boolean => useContext(PageShown);
