// One suggestion: its title with where it holds and how well it is proven; opened, the rule, why, and the proof. A new one is accepted, as it
// is or in the user's own words, or refused with a reason; one decided on says when and can be taken back.

import { useRef, useState, type ReactElement } from "react";
import type { HostClient } from "pomade-kit/sdk";

import type { Aim } from "../../../shared/analysis-starting.ts";
import type { Session } from "../../../shared/sessions.ts";
import type { RefuseParams, SuggestionTold } from "../../../shared/suggestions.ts";
import { Button } from "../../core/Button.tsx";
import { CaretIcon, CheckIcon, ChevronIcon } from "../../core/icons.tsx";
import { Menu, type MenuEntry } from "../../core/Menu.tsx";
import { inlineStamp } from "../../sessions/table-model.ts";
import { useSuggestion } from "../data/useSuggestions.ts";
import { countText, dayText } from "../parts/format.ts";
import { unansweredText } from "../parts/problem.ts";
import { IN_DOCS, REASONS, numberProof, reasonText, ruleOf, speakerText, whereText, type ProjectNames } from "./model.ts";
import { ProofStrength, Quote, SessionLink, focusNext } from "./parts.tsx";
import styles from "./Suggestions.module.css";

/** The longest text the backend takes. */
const TEXT_MAX = 2000;
export const AIM_LABELS: Record<Aim, string> = { speed: "Speed", effort: "My effort", tokens: "Tokens" };

export interface CardProps {
  host: HostClient;
  suggestion: SuggestionTold;
  names: ProjectNames;
  sessions: ReadonlyMap<string, Session>;
  now: Date;
  open: boolean;
  onToggle: () => void;
  /** The user's own wording while they write it; `null`: they do not. */
  draft: string | null;
  onDraft: (draft: string | null) => void;
  /** `text`: the user's own wording. */
  onAccept: (text?: string) => void;
  onRefuse: (why: Omit<RefuseParams, "id">) => void;
  onBack: () => void;
}

export function Card({ host, suggestion, names, sessions, now, open, onToggle, draft, onDraft, onAccept, onRefuse, onBack }: CardProps): ReactElement {
  const card = useRef<HTMLElement>(null);
  const refuseButton = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<DOMRect | null>(null);
  /** A reason in the user's words, while they write it. */
  const [reason, setReason] = useState<string | null>(null);
  const { id, title, state, since, refused, project, strength } = suggestion;
  const isNew = state === "new";
  const editing = isNew && open && draft !== null;

  const leaving = (step: () => void): void => {
    focusNext(card.current);
    step();
  };
  const toHead = (): void => card.current?.querySelector<HTMLElement>("[data-landing]")?.focus({ preventScroll: true });
  const stopReason = (): void => {
    setReason(null);
    toHead();
  };
  const stopEditing = (): void => {
    onDraft(null);
    toHead();
  };

  const why = reasonText(refused);
  const reasons: MenuEntry[] = [
    { kind: "head", label: "Why not?" },
    { kind: "item", id: "in-docs", label: IN_DOCS, run: () => leaving(() => onRefuse({ inDocs: true })) },
    ...REASONS.map((label): MenuEntry => ({ kind: "item", id: label, label, run: () => leaving(() => onRefuse({ reason: label })) })),
    { kind: "separator" },
    { kind: "item", id: "other", label: "Another reason…", run: () => setReason("") },
    { kind: "item", id: "none", label: "Without a reason", run: () => leaving(() => onRefuse({})) },
  ];
  return (
    <article ref={card} id={`suggestion-${id}`} className={styles.card} data-open={open ? "" : undefined} data-testid="suggestion" data-id={id}>
      <div className={styles.cardHead}>
        <button type="button" className={styles.cardTitle} aria-expanded={open} data-landing="" data-testid="card-toggle" onClick={onToggle}>
          <span className={styles.chevron}>
            <ChevronIcon size={14} />
          </span>
          <span className={styles.cardWords}>
            <b>{title}</b>
            <span className={styles.meta}>
              <span>{whereText(project, names)}</span>
              <ProofStrength strength={strength} />
              <span>from {countText(suggestion.sessions.length, "session")}</span>
            </span>
          </span>
        </button>
        {isNew && !editing && reason === null && (
          <span className={styles.cardActions}>
            <Button data-testid="accept" title="It waits under To apply. No document is changed." onClick={() => leaving(() => onAccept())}>
              <CheckIcon size={14} />
              Accept
            </Button>
            <button
              ref={refuseButton}
              type="button"
              className={styles.refuse}
              title="It stays under Refused, with your reason. The next run reads it"
              aria-haspopup="menu"
              aria-expanded={menu !== null}
              data-testid="refuse"
              onClick={(event) => setMenu(event.currentTarget.getBoundingClientRect())}
            >
              Refuse
              <CaretIcon size={12} />
            </button>
          </span>
        )}
      </div>
      {isNew && reason !== null && (
        <form
          className={styles.reasonForm}
          onSubmit={(event) => {
            event.preventDefault();
            if (reason.trim() !== "") leaving(() => onRefuse({ reason: reason.trim() }));
          }}
        >
          <input
            className={styles.input}
            autoFocus
            value={reason}
            maxLength={TEXT_MAX}
            placeholder="Why not?"
            aria-label="Why not"
            data-testid="reason"
            onChange={(event) => setReason(event.target.value)}
            onKeyDown={(event) => event.key === "Escape" && stopReason()}
          />
          <Button type="submit" disabled={reason.trim() === ""} data-testid="refuse-with-reason">
            Refuse
          </Button>
          <Button onClick={stopReason}>Cancel</Button>
        </form>
      )}
      {(state === "refused" || state === "applied") && (
        <p className={styles.decided} data-testid="decided">
          {state === "applied" ? "Applied" : "Refused"} {inlineStamp(since, now)}
          {state === "refused" && why !== null && `: ${why}`}
          <button
            type="button"
            className={styles.link}
            title={state === "applied" ? "It goes back to To apply" : "It waits for your decision again"}
            data-testid="take-back"
            onClick={() => leaving(onBack)}
          >
            {state === "applied" ? "Not yet" : "Take it back"}
          </button>
        </p>
      )}
      {open && (
        <div className={styles.cardBody} data-testid="card-body">
          <h3>What to do from now on</h3>
          {editing ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                leaving(() => onAccept(draft.trim() === suggestion.text ? undefined : draft.trim()));
              }}
            >
              <textarea
                className={styles.area}
                autoFocus
                value={draft}
                rows={4}
                maxLength={TEXT_MAX}
                aria-label="What to do from now on"
                data-testid="rule-text"
                onChange={(event) => onDraft(event.target.value)}
                onKeyDown={(event) => event.key === "Escape" && stopEditing()}
              />
              <div className={styles.buttons}>
                <Button type="submit" kind="primary" disabled={draft.trim() === ""} data-testid="accept-edited">
                  Accept my text
                </Button>
                <Button onClick={stopEditing}>Cancel</Button>
              </div>
            </form>
          ) : (
            <p className={styles.rule} data-testid="rule">
              {ruleOf(suggestion)}
            </p>
          )}
          {isNew && !editing && (
            <div className={styles.buttons}>
              <Button data-testid="edit" onClick={() => onDraft(suggestion.text)}>
                Edit and accept…
              </Button>
            </div>
          )}
          <Reasons host={host} id={id} sessions={sessions} now={now} />
          <p className={styles.made}>
            Made {dayText(suggestion.madeAt, now)} · to optimize for {AIM_LABELS[suggestion.optimisedFor].toLowerCase()}
          </p>
        </div>
      )}
      {menu !== null && (
        <Menu
          label="Why not"
          testId="refuse-menu"
          anchor={menu}
          entries={reasons}
          onClose={() => {
            setMenu(null);
            refuseButton.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </article>
  );
}

/** Why, and the proof: asked for when the card opens. */
function Reasons({ host, id, sessions, now }: Pick<CardProps, "host" | "sessions" | "now"> & { id: number }): ReactElement {
  const { value, problem } = useSuggestion(host, id);
  if (value === null) {
    const { title, text } = unansweredText("the proof", problem);
    return (
      <p className={styles.unread} data-testid="proof-unread">
        {problem === null ? `${title}…` : `${title}. ${text}`}
      </p>
    );
  }
  const quotes = value.proof.flatMap((one) => (one.kind === "quote" ? [one] : []));
  const numbers = value.proof.flatMap((one) => (one.kind === "number" ? [{ ...one, ...numberProof(one) }] : []));
  return (
    <>
      <h3>Why</h3>
      <p>{value.why}</p>
      <h3>Proof</h3>
      {quotes.length > 0 && (
        <ul className={styles.proofs}>
          {quotes.map(({ quote, session, saidAt, by }, i) => (
            <li key={i}>
              <Quote title={speakerText(by)}>{quote}</Quote>
              <SessionLink id={session} known={sessions} date={saidAt} results now={now} />
            </li>
          ))}
        </ul>
      )}
      {numbers.length > 0 && (
        <dl className={styles.numbers}>
          {numbers.map(({ value: counted, label, session }, i) => (
            <div key={i}>
              <dt>{counted}</dt>
              <dd>
                {label} · <SessionLink id={session} known={sessions} now={now} />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}
