import type { HostClient } from "pomade-kit/sdk";

/** What every page of the wide tab gets. Its target is in the route (`analysisPageOf`, `sessionOf`); `navigate` changes it. */
export interface PageProps {
  host: HostClient;
  route: string;
  navigate: (route: string) => void;
}
