// To apply: the accepted suggestions by what they are for. The app puts none into effect: a group is copied for an agent, or seen to by hand, and ticked.

import type { ReactElement } from "react";

import type { SuggestionTold } from "../../../shared/suggestions.ts";
import { Button } from "../../core/Button.tsx";
import { CheckIcon, CopyIcon } from "../../core/icons.tsx";
import { inlineStamp } from "../../sessions/table-model.ts";
import { groupsToApply, ruleOf, type ProjectNames } from "./model.ts";
import { focusNext } from "./parts.tsx";
import styles from "./Suggestions.module.css";

export interface ToApplyProps {
  list: readonly SuggestionTold[];
  names: ProjectNames;
  now: Date;
  /** The one the page was opened at stands out. */
  target: number | null;
  onCopy: (project: string | null) => void;
  onApply: (ids: number[]) => void;
  onBack: (suggestion: SuggestionTold) => void;
}

export function ToApply({ list, names, now, target, onCopy, onApply, onBack }: ToApplyProps): ReactElement {
  return (
    <section data-testid="section-accepted">
      <p className={styles.hint}>The app changes nothing itself. Put these into effect yourself, or copy them for an agent who helps you with it.</p>
      {list.length === 0 && <p className={styles.nothing}>Nothing to apply. What you accept comes here.</p>}
      {groupsToApply(list, names).map(({ project, name, list: its }) => (
        <section key={project ?? ""} className={styles.group} aria-label={name} data-testid="apply-group">
          <div className={styles.groupHead}>
            <b title={name}>{name}</b>
            <span className={styles.groupActions}>
              <Button title="Copy for an agent" aria-label="Copy for an agent" data-testid="copy-for-agent" onClick={() => onCopy(project)}>
                <CopyIcon />
              </Button>
              <Button
                title="All of them are in effect now"
                data-testid="apply-all"
                onClick={(event) => {
                  focusNext(event.currentTarget.closest<HTMLElement>("section"));
                  onApply(its.map(({ id }) => id));
                }}
              >
                <CheckIcon size={14} />
                Apply all
              </Button>
            </span>
          </div>
          <ul>
            {its.map((one) => (
              <li key={one.id} id={`suggestion-${one.id}`} className={styles.applyRow} data-target={one.id === target ? "" : undefined} data-testid="to-apply" data-id={one.id}>
                <p title={one.title}>
                  {ruleOf(one)}
                  {one.ownText !== null && (
                    <>
                      {" "}
                      <span className={styles.chip}>your text</span>
                    </>
                  )}
                </p>
                <span className={styles.rowEnd}>
                  <span className={styles.faint}>Accepted {inlineStamp(one.since, now)}</span>
                  <button
                    type="button"
                    className={styles.link}
                    title="It waits for your decision again"
                    data-testid="take-back"
                    onClick={(event) => {
                      focusNext(event.currentTarget.closest("li"));
                      onBack(one);
                    }}
                  >
                    Take back
                  </button>
                  <Button
                    title="It is in effect now"
                    data-landing=""
                    data-testid="apply"
                    onClick={(event) => {
                      focusNext(event.currentTarget.closest("li"));
                      onApply([one.id]);
                    }}
                  >
                    <CheckIcon size={14} />
                    Applied
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </section>
  );
}
