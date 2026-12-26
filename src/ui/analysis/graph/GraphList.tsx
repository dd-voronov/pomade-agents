// The graph's list: pieces with their last change, in groups if asked for, topics before them. More of it is read as it is scrolled.

import type { ReactElement, ReactNode, Ref } from "react";

import type { FoundGroup, FoundRow, GraphFound, TopicCounted } from "../../../shared/graph-page.ts";
import { TopicIcon } from "../../core/icons.tsx";
import { useOpenTarget } from "../../core/open-target.ts";
import { formatStamp } from "../../sessions/table-model.ts";
import { Highlighted, SearchPattern } from "../../sessions/Highlight.tsx";
import { searchPattern } from "../../sessions/search-model.ts";
import type { Pages } from "../data/usePages.ts";
import { countText, numberText, typeText } from "../parts/format.ts";
import { changeText, emptyText, groupProjectText, listTitle, projectsText, stampText, type Look, type Meant } from "./graph-model.ts";
import styles from "./Graph.module.css";
import { askedOf } from "./search-keys.ts";
import { Matched, NextPage, Signs } from "./Small.tsx";

/** A row: a piece may stand in several groups, so its id alone does not tell it. */
export interface Place {
  key: string;
  id: string;
}
export interface Listed extends Meant {
  topics: readonly TopicCounted[];
  topicsTotal: number;
  items: readonly FoundRow[];
  groups: ReadonlyMap<string, FoundGroup>;
  total: number;
  /** How many match and are not there, for they are marked as wrong. */
  wrong: number;
  /** Topics and pieces, from top to bottom. */
  places: readonly Place[];
}

const topicKey = ({ id }: TopicCounted): string => `topic ${id}`;
const rowKey = ({ id, group }: FoundRow): string => `${group ?? ""} ${id}`;

/** The pages as one list. */
export function listed(pages: readonly GraphFound[], look: Pick<Look, "wrong" | "orphans">): Listed {
  const [first] = pages;
  // Orphans come page by page; topics that a text may mean are on every page. No topic can be marked as wrong.
  const topics = look.orphans ? pages.flatMap((page) => page.topics) : look.wrong ? [] : (first?.topics ?? []);
  const items = pages.flatMap((page) => page.items);
  return {
    topics,
    topicsTotal: look.orphans ? (first?.topicsTotal ?? 0) : topics.length,
    items,
    groups: new Map(pages.flatMap((page) => page.groups.map((group) => [group.group, group]))),
    total: first?.total ?? 0,
    wrong: first?.leftOut.disputed ?? 0,
    sessions: first?.sessions ?? [],
    sessionsTotal: first?.sessionsTotal ?? 0,
    databaseProblem: first?.databaseProblem ?? null,
    places: [...topics.map((topic) => ({ key: topicKey(topic), id: topic.id })), ...items.map((row) => ({ key: rowKey(row), id: row.id }))],
  };
}

/** `only`: the session all of the list comes from; a row need not say it. */
function PieceRow({ row, look, only, now, current, onOpen }: { row: FoundRow; look: Look; only: string | undefined; now: Date; current: boolean; onOpen: () => void }): ReactElement {
  const { at, atFrom } = row.change;
  const project = projectsText(row.projects);
  return (
    <button type="button" className={`${styles.row} ${styles.piece}`} aria-current={current} data-testid="piece-row" data-id={row.id} data-key={rowKey(row)} onClick={onOpen}>
      <span className={styles.text}>
        <Matched text={row.text} ranges={row.matches.text} />
      </span>
      <span className={styles.became}>
        <span title={at === null ? undefined : atFrom === "session" ? "The day of its session. When it was added is not known" : formatStamp(at, now)}>{stampText(at, now)}</span>
        <span>{changeText(row)}</span>
      </span>
      <span className={styles.meta}>
        <span>{typeText(row.type)}</span>
        {look.group !== "session" && row.session !== null && row.session.id !== only && <span>{row.session.name}</span>}
        {look.group !== "project" && <span>{project ?? "no project"}</span>}
        <Signs piece={row} wrong={look.wrong || row.status === "disputed"} />
      </span>
    </button>
  );
}

function TopicRow({ topic, current, onOpen }: { topic: TopicCounted; current: boolean; onOpen: () => void }): ReactElement {
  return (
    <button type="button" className={styles.row} aria-current={current} data-testid="topic-row" data-id={topic.id} data-key={topicKey(topic)} onClick={onOpen}>
      <span className={styles.text}>
        <span className={styles.topicMark}>
          <TopicIcon />
        </span>
        <Highlighted text={topic.name} />
      </span>
      <span className={styles.meta}>
        <span>{topic.type === "session" ? "Session" : "Topic"}</span>
        <span>{countText(topic.signals, "piece")}</span>
      </span>
    </button>
  );
}

const Head = ({ children, count }: { children: ReactNode; count: string }): ReactElement => (
  <div className={styles.head} data-testid="list-head">
    {children}
    <span>{count}</span>
  </div>
);

function GroupHead({ group: { session, project, items }, by }: { group: FoundGroup; by: Look["group"] }): ReactElement {
  const open = useOpenTarget();
  const count = numberText(items);
  if (by === "project") return <Head count={count}>{project === null ? <b title="Nothing says which project it holds for">No project</b> : <b>{groupProjectText(project)}</b>}</Head>;
  if (session === null) return <Head count={count}>{<b title="From older sessions, or brought from another graph">From before</b>}</Head>;
  const name = groupProjectText(project);
  return (
    <Head count={name === null ? count : `${name} · ${count}`}>
      {session.inApp ? (
        <button type="button" title={`Open “${session.name}”`} onClick={() => open({ kind: "session", id: session.id })}>
          {session.name}
        </button>
      ) : (
        <b title={session.name}>{session.name}</b>
      )}
    </Head>
  );
}

/** The rows that stand one after another in the same group. */
function runsOf(items: readonly FoundRow[]): { group: string | null; rows: FoundRow[] }[] {
  const runs: { group: string | null; rows: FoundRow[] }[] = [];
  for (const row of items) {
    const last = runs.at(-1);
    if (last !== undefined && last.group === row.group) last.rows.push(row);
    else runs.push({ group: row.group, rows: [row] });
  }
  return runs;
}

export interface GraphListProps {
  scroll: Ref<HTMLDivElement>;
  list: Listed;
  /** What the list shows; the answer to what is typed right now may still be on its way. */
  look: Look;
  now: Date;
  selected: string | null;
  onOpen: (place: Place) => void;
  next: Pick<Pages<unknown>, "more" | "problem">;
  /** Shows those that are marked as wrong. */
  onWrong: () => void;
}

export function GraphList({ scroll, list, look, now, selected, onOpen, next, onWrong }: GraphListProps): ReactElement {
  const { topics, topicsTotal, items, groups, total, places } = list;
  const { keys, words } = askedOf(look);
  const only = keys.find(({ key }) => key === "session-id")?.value;
  const row = (one: FoundRow): ReactElement => <PieceRow key={rowKey(one)} row={one} look={look} only={only} now={now} current={one.id === selected} onOpen={() => onOpen({ key: rowKey(one), id: one.id })} />;
  const flat = look.group === null || places.length === 0;
  return (
    <div ref={scroll} className={styles.list} data-scrolls data-testid="graph-list">
      {flat ? (
        <Head count={numberText(topicsTotal + total)}>
          <b>{listTitle(look, list)}</b>
        </Head>
      ) : (
        topicsTotal > 0 && (
          <Head count={numberText(topicsTotal)}>
            <b>Topics</b>
          </Head>
        )
      )}
      {keys.length > 0 && list.wrong > 0 && !look.wrong && (
        <p className={styles.left} data-testid="graph-left-out">
          {numberText(list.wrong)} marked as wrong {list.wrong === 1 ? "is" : "are"} left out.{" "}
          <button type="button" onClick={onWrong}>
            Show {list.wrong === 1 ? "it" : "them"}
          </button>
        </p>
      )}
      <SearchPattern.Provider value={searchPattern(words)}>
        {topics.map((topic) => (
          <TopicRow key={topicKey(topic)} topic={topic} current={topic.id === selected} onOpen={() => onOpen({ key: topicKey(topic), id: topic.id })} />
        ))}
      </SearchPattern.Provider>
      {places.length === 0 && (
        <p className={styles.nothing} data-testid="graph-nothing">
          {emptyText(look, list)}
        </p>
      )}
      {runsOf(items).map(({ group, rows }) => {
        const told = group === null ? undefined : groups.get(group);
        return told === undefined ? (
          rows.map(row)
        ) : (
          <section key={told.group} data-testid="group">
            <GroupHead group={told} by={look.group} />
            {rows.map(row)}
          </section>
        );
      })}
      <NextPage list={next} />
    </div>
  );
}
