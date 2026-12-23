// The agent of an agent provider — an app that runs agents — as a card and as a row of the list
// (ARCHITECTURE §3.3), in the frames of `AgentCard` and `AgentRow`: its icon, name and role line, the
// agents that ran its sessions, when it was last active, on how many days this week, this week's work
// sessions and ~$, and the ~$ split by the provider's roles. A click anywhere opens the Sessions tab
// filtered to what it started; the agents it runs on open their own pages. It is not an agent to start
// or to edit. Everything the provider reported is shown as text, its icon as an image.

import { Fragment, type CSSProperties, type MouseEvent, type ReactElement } from "react";

import { SessionsIcon } from "../../core/icons.tsx";
import { ProviderIcon } from "../../core/ProviderIcon.tsx";
import { formatMoney } from "../../sessions/table-model.ts";
import type { RosterTools } from "./AgentCard.tsx";
import { barParts, joint, namesText, shareText, shareTitle, type ProviderView, type RoleColor } from "./provider-model.ts";
import { lastActiveText, sessionCount, weekText } from "./roster-model.ts";
import card from "./AgentCard.module.css";
import list from "./AgentList.module.css";
import controls from "./controls.module.css";
import styles from "./ProviderCard.module.css";

export interface ProviderProps {
  provider: ProviderView;
  tools: RosterTools;
  now: Date;
}

/** A button's own action in a card or row that is itself clicked. */
const inner =
  (run: () => void) =>
  (e: MouseEvent): void => {
    e.stopPropagation();
    run();
  };

const openTitle = (provider: ProviderView): string => `Show the sessions ${provider.name} started`;
const daysText = (n: number): string => `${n} day${n === 1 ? "" : "s"}`;
const namesOf = (provider: ProviderView): string => namesText(provider.ranBy.map((agent) => agent.name));
/** What follows the names in "Runs on the … agent, with its settings". */
const agentsWord = (provider: ProviderView): string => (provider.ranBy.length === 1 ? "agent, with its settings" : "agents, with their settings");
const runsOnText = (provider: ProviderView): string => `Runs on the ${namesOf(provider)} ${agentsWord(provider)}`;

/** The names of the agents that ran its sessions, each a link to its page. */
function RanByNames({ provider, tools }: { provider: ProviderView; tools: RosterTools }): ReactElement {
  return (
    <>
      {provider.ranBy.map((agent, i) => (
        <Fragment key={agent.id}>
          {joint(i, provider.ranBy.length)}
          {agent.page ? (
            <button type="button" className={card.link} title={`Open ${agent.name}'s page`} data-testid={`provider-agent-${provider.app}-${agent.id}`} onClick={inner(() => tools.actions.openAgent(agent.id))}>
              {agent.name}
            </button>
          ) : (
            agent.name
          )}
        </Fragment>
      ))}
    </>
  );
}

const roundOf = ({ round }: RoleColor): CSSProperties => ({ "--round": round }) as CSSProperties;

function Split({ provider }: { provider: ProviderView }): ReactElement | null {
  const { app, split } = provider;
  if (split.length === 0) return null;
  const parts = barParts(split);
  return (
    <div className={styles.split} data-testid={`provider-split-${app}`}>
      {parts.length > 0 && (
        <div className={styles.bar} role="img" aria-label={`This week's cost: ${parts.map(({ share, cost }) => `${share.label} ${formatMoney(cost)}`).join(", ")}`}>
          {parts.map(({ share, cost }) => (
            <span key={share.id} data-tint={share.color.tint} style={{ ...roundOf(share.color), flexGrow: cost }} title={shareTitle(share)} data-testid="split-part" data-role={share.id} />
          ))}
        </div>
      )}
      <div className={styles.legend}>
        {split.map((share) => (
          <span key={share.id} className={styles.key} title={shareTitle(share)} data-testid="split-key" data-role={share.id}>
            <i data-tint={share.color.tint} style={roundOf(share.color)} />
            <span className={styles.keyLabel}>{share.label}</span>
            <span className={card.faint}>{shareText(share)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function SessionsButton({ provider, open, small }: { provider: ProviderView; open: () => void; small?: boolean }): ReactElement {
  return (
    <button type="button" className={small === true ? `${controls.btn} ${controls.small}` : controls.btn} title={openTitle(provider)} data-testid={`provider-sessions-${provider.app}`} onClick={inner(open)}>
      <SessionsIcon size={14} />
      Sessions
    </button>
  );
}

export function ProviderCard({ provider, tools, now }: ProviderProps): ReactElement {
  const { app, name, role, icon, ranBy, week } = provider;
  const open = (): void => tools.commands.openProviderSessions(app);
  const also = ranBy.length === 0 ? null : `Its sessions also count under ${namesOf(provider)}.`;
  return (
    <article className={`${card.card} ${styles.click}`} title={openTitle(provider)} data-testid={`provider-card-${app}`} onClick={open}>
      <div className={card.top}>
        <ProviderIcon icon={icon} size={18} />
        <button type="button" className={card.name} title={openTitle(provider)} data-testid={`provider-name-${app}`} onClick={inner(open)}>
          {name}
        </button>
      </div>
      <div className={card.sub} title={ranBy.length === 0 ? undefined : runsOnText(provider)} data-testid={`provider-runs-on-${app}`}>
        {ranBy.length === 0 ? (
          "Pomade app"
        ) : (
          <>
            Runs on the <RanByNames provider={provider} tools={tools} /> {agentsWord(provider)}
          </>
        )}
      </div>
      <div className={`${card.role} ${styles.role}`} title={role} data-testid={`provider-role-${app}`}>
        {role}
      </div>
      <div className={styles.also} title={also ?? undefined} data-testid={`provider-also-${app}`}>
        {also}
      </div>
      <dl className={card.facts}>
        <dt>Last active</dt>
        <dd data-testid={`provider-last-${app}`}>{lastActiveText(provider.lastActiveAt, now)}</dd>
        <dt>Days active</dt>
        <dd title="Days this week on which its sessions spent anything" data-testid={`provider-days-${app}`}>
          {`${week.days} this week`}
        </dd>
        <dt>This week</dt>
        <dd title="Work sessions this week, and their cost" data-testid={`provider-week-${app}`}>
          {weekText(week)}
        </dd>
      </dl>
      <Split provider={provider} />
      <div className={card.actions}>
        <SessionsButton provider={provider} open={open} />
      </div>
    </article>
  );
}

export function ProviderRow({ provider, tools, now }: ProviderProps): ReactElement {
  const { app, name, role, icon, ranBy, week, split } = provider;
  const open = (): void => tools.commands.openProviderSessions(app);
  const second = split.length === 0 ? role : split.map((share) => `${share.label} ${shareText(share)}`).join(" · ");
  const quiet = week.sessions === 0 && week.costUsd === null;
  const also = ranBy.length === 0 ? "" : `. They also count under ${namesOf(provider)}.`;
  return (
    <div className={`${list.row} ${styles.click}`} title={openTitle(provider)} data-testid={`provider-card-${app}`} onClick={open}>
      <div className={list.agent}>
        <div className={list.line1}>
          <ProviderIcon icon={icon} size={15} />
          <button type="button" className={list.name} title={openTitle(provider)} data-testid={`provider-name-${app}`} onClick={inner(open)}>
            {name}
          </button>
        </div>
        <div className={list.line2} title={split.length === 0 ? role : `${second} this week`} data-testid={`provider-split-${app}`}>
          {second}
        </div>
      </div>
      <div className={list.model}>
        <div className={list.cell}>Pomade app</div>
        {ranBy.length > 0 && (
          <div className={`${list.cell} ${list.faint}`} title={runsOnText(provider)} data-testid={`provider-runs-on-${app}`}>
            runs on <RanByNames provider={provider} tools={tools} />
          </div>
        )}
      </div>
      <div className={list.connected}>
        <span className={list.faint} title={`${name} is a Pomade app: projects are not connected to it`}>
          —
        </span>
      </div>
      <div className={list.last}>
        <div className={list.cell} data-testid={`provider-last-${app}`}>
          {lastActiveText(provider.lastActiveAt, now)}
        </div>
        {!quiet && (
          <div className={`${list.cell} ${list.faint}`} title={`Active on ${daysText(week.days)} this week`} data-testid={`provider-days-${app}`}>
            {`${daysText(week.days)} active`}
          </div>
        )}
      </div>
      <div className={list.week} title={`Work sessions this week, and their cost${also}`} data-testid={`provider-week-${app}`}>
        {quiet ? (
          <span className={list.faint}>—</span>
        ) : (
          <>
            <div className={list.cell}>{sessionCount(week.sessions)}</div>
            {week.costUsd !== null && <div className={`${list.cell} ${list.faint}`}>{formatMoney(week.costUsd)}</div>}
          </>
        )}
      </div>
      <div className={list.actions}>
        <SessionsButton provider={provider} open={open} small />
      </div>
    </div>
  );
}
