// A find in the user's language: their words beside the better ones, why, and the mark "wrong".

import type { ReactElement } from "react";

import type { LanguageFind } from "../../../shared/analysis-runs.ts";
import { ArrowIcon } from "../../core/icons.tsx";
import { CopyFind } from "./CopyFind.tsx";
import styles from "./Finds.module.css";
import { aboutFind, compared, languageTypeText, type Word } from "./words.ts";
import { MarkedItem, type OnMark } from "./Wrong.tsx";

const Words = ({ words, as }: { words: Word[]; as: "yours" | "better" }): ReactElement => (
  <>
    {words.map(({ text, changed }, i) =>
      changed ? (
        <mark key={i} className={styles.changed} data-as={as}>
          {text}
        </mark>
      ) : (
        text
      ),
    )}
  </>
);

export interface LanguageItemProps {
  find: LanguageFind;
  /** How often it was found; `null`: once. */
  times: { text: string; title?: string } | null;
  onMark: OnMark;
  /** With an icon that copies the better words. */
  copies?: boolean;
}

export function LanguageItem({ find, times, onMark, copies = false }: LanguageItemProps): ReactElement {
  const { type, quote, finding, context, mark } = find;
  // A structure is another order of thoughts, and a style is the user's own, with nothing better beside it: no word of them is changed for another.
  const words = type === "style" || type === "structure" ? { yours: [{ text: quote, changed: false }], better: [{ text: finding, changed: false }] } : compared(quote, finding);
  return (
    <MarkedItem
      mark={mark}
      onMark={onMark}
      testId="find"
      head={
        <>
          <span className={styles.type}>{languageTypeText(type)}</span>
          {times !== null && (
            <span className={styles.chip} title={times.title}>
              {times.text}
            </span>
          )}
          {copies && <CopyFind text={finding} label={type === "style" || type === "structure" ? "Copy what is said of it" : "Copy the better words"} />}
        </>
      }
    >
      <p className={styles.yours} data-testid="yours" title={context ?? undefined}>
        <Words words={words.yours} as="yours" />
      </p>
      <p className={styles.better} data-testid="better">
        {type !== "style" && (
          <span className={styles.arrow}>
            <ArrowIcon />
          </span>
        )}
        <span>
          <Words words={words.better} as="better" />
        </span>
      </p>
      {aboutFind(find).map((text) => (
        <p key={text} className={styles.why}>
          {text}
        </p>
      ))}
    </MarkedItem>
  );
}
