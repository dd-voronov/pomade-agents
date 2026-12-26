// The agent folders that belong to agent providers (`ProviderAgent.folder`, docs/contracts/agent-providers.md "Agent
// providers"): where an app's own sessions sign in and leave their transcripts. Such a folder is no agent
// of the roster (`roster.ts`), and its sessions are the provider's agent's.

import type { KeptProvider } from "../records/record-file.ts";
import type { FileSet } from "../records/record-store.ts";

export interface FolderClaims {
  /** The folders claimed now, by name under `Agents/`, each with the id of its provider's agent. */
  read(): ReadonlyMap<string, string>;
  /** Called when `read` may answer otherwise; returns an unsubscribe function. */
  onChange(listener: () => void): () => void;
}

export const NO_CLAIMS: FolderClaims = { read: () => new Map(), onChange: () => () => undefined };

/** The claims among the agents the providers reported. A folder two of them name is the first one's, by app id. */
export function folderClaims(providers: Pick<FileSet<KeptProvider>, "ids" | "get" | "onChange">): FolderClaims {
  return {
    read() {
      const claims = new Map<string, string>();
      for (const app of providers.ids().sort()) {
        const agent = providers.get(app)?.value?.agent;
        if (agent?.folder !== undefined && !claims.has(agent.folder)) claims.set(agent.folder, agent.id);
      }
      return claims;
    },
    onChange: (listener) => providers.onChange(() => listener()),
  };
}
