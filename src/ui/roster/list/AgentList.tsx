// The list view: a header row, one row per agent, and one per provider's agent after the built-ins.

import type { ReactElement } from "react";

import type { RosterTools } from "./AgentCard.tsx";
import { AgentRow } from "./AgentRow.tsx";
import { ProviderRow } from "./ProviderCard.tsx";
import { beforeProviders, type ProviderView } from "./provider-model.ts";
import type { AgentView } from "./roster-model.ts";
import styles from "./AgentList.module.css";

export interface AgentListProps {
  /** Which of the Roster's two lists this is. */
  section: "shown" | "hidden";
  agents: readonly AgentView[];
  providers: readonly ProviderView[];
  tools: RosterTools;
  now: Date;
}

export function AgentList({ section, agents, providers, tools, now }: AgentListProps): ReactElement {
  const at = beforeProviders(agents);
  const row = (agent: AgentView): ReactElement => <AgentRow key={agent.id} agent={agent} tools={tools} now={now} />;
  return (
    <div className={styles.list} data-testid={`roster-list-${section}`}>
      <div className={styles.head}>
        <span>
          Agent
        </span>
        <span className={styles.hModel}>
          Provider · model
        </span>
        <span className={styles.hConnected} title="By work sessions in the last 90 days">
          Connected to
        </span>
        <span className={styles.hLast}>
          Last active
        </span>
        <span className={styles.hWeek}>
          This week
        </span>
        <span />
      </div>
      {agents.slice(0, at).map(row)}
      {providers.map((provider) => (
        <ProviderRow key={provider.app} provider={provider} tools={tools} now={now} />
      ))}
      {agents.slice(at).map(row)}
    </div>
  );
}
