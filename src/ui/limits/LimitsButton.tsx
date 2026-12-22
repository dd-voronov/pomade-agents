// The limits in the Roster's header (ARCHITECTURE §3.9): one block per account, its name over its number in
// short. A click opens a popover with a row per account — every limit with the share used, its bar
// and its reset, the plan and the agents — and the agents on no account. A click outside, Esc or
// leaving the frame closes it. The header hides blocks from the end when it is narrow (`useHeaderFit`).

import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";

import { CaretIcon, WarningIcon } from "../core/icons.tsx";
import { readingKnown, type LimitAccount, type LimitsAnswer, type LimitWindow } from "../../shared/limits.ts";
import { agentsIn, noAccounts, planText, readProblem, toneOf, usedOf, windowLabel, windowNote, windowTip } from "./limits-model.ts";
import { AccountBrief, LimitBar, LimitsAge, RefreshButton } from "./parts.tsx";
import type { LimitsRead } from "./useLimits.ts";
import shared from "./Limits.module.css";
import styles from "./LimitsButton.module.css";

/** The room the popover keeps to the tab's left edge. */
const EDGE = 16;

function WindowCell({ window, known, now }: { window: LimitWindow; known: boolean; now: Date }): ReactElement {
  const note = windowNote(window, known, now);
  return (
    <div className={styles.window} title={known ? windowTip(window, now) : undefined} data-testid="limit-window" data-window={window.id} data-tone={known ? toneOf(window) : "off"}>
      <div className={styles.top} data-tone={known ? undefined : "off"}>
        <span className={styles.label}>{windowLabel(window)}</span>
        <span>
          <span className={shared.percent}>{usedOf(window)}%</span> <span className={styles.word}>used</span>
        </span>
      </div>
      <LimitBar window={window} known={known} />
      <div className={styles.note} data-testid="limit-note">
        {note.strong ? <b>{note.text}</b> : note.text}
      </div>
    </div>
  );
}

function AccountRow({ account, now }: { account: LimitAccount; now: Date }): ReactElement {
  const known = readingKnown(account, now);
  const problem = readProblem(account, now);
  const agents = account.agents.join(", ");
  const plan = planText(account);
  return (
    <div className={styles.row} data-testid="limits-account" data-account={account.id}>
      <div className={styles.who}>
        <div className={styles.whoName} title={account.email ?? undefined}>
          {account.name}
          {plan !== "" && <span className={shared.plan}>{plan}</span>}
        </div>
        <div className={styles.agents} title={agents} data-testid="limits-agents">
          {problem === null ? (
            agents
          ) : (
            <span className={styles.problem}>
              <WarningIcon size={12} />
              {problem}
            </span>
          )}
        </div>
      </div>
      <div className={styles.windows}>
        {account.windows.map((window) => (
          <WindowCell key={window.id} window={window} known={known} now={now} />
        ))}
      </div>
    </div>
  );
}

function NoAccounts({ answer }: { answer: LimitsAnswer | null }): ReactElement {
  const { state } = noAccounts(answer);
  return (
    <div className={shared.none} data-testid="limits-none">
      {state === "reading" && "Asking your agents who they are signed in as…"}
      {state === "problem" && `The limits could not be read. ${answer?.problem ?? ""}`}
      {state === "unknown" && "The limits could not be read."}
      {state === "signed-out" && (
        <>
          No agent is signed in to a subscription. Start one and run <code>/login</code>; its limits show here.
        </>
      )}
    </div>
  );
}

const OTHERS = [
  { state: "signed-out", label: "Not signed in" },
  { state: "no-subscription", label: "No subscription" },
  { state: "unknown", label: "Could not ask" },
] as const;

function LimitsRows({ answer, now }: { answer: LimitsAnswer | null; now: Date }): ReactElement {
  const accounts = answer?.accounts ?? [];
  return (
    <div className={styles.block}>
      {accounts.length === 0 ? <NoAccounts answer={answer} /> : accounts.map((account) => <AccountRow key={account.id} account={account} now={now} />)}
      {answer !== null &&
        OTHERS.map(({ state, label }) => {
          const agents = agentsIn(answer, state);
          return agents.length === 0 ? null : (
            <div key={state} className={styles.others} data-testid={`limits-${state}`}>
              {label}: {agents.join(", ")}
            </div>
          );
        })}
    </div>
  );
}

function Popover({ limits, now }: { limits: LimitsRead; now: Date }): ReactElement {
  const box = useRef<HTMLDivElement>(null);
  // It hangs from the button's right edge; one that would leave the tab to the left moves right.
  useLayoutEffect(() => {
    const place = (): void => {
      const pop = box.current;
      if (pop === null) return;
      pop.style.right = "0px";
      const over = EDGE - pop.getBoundingClientRect().left;
      if (over > 0) pop.style.right = `${-over}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  });
  return (
    <div ref={box} className={styles.popover} role="dialog" aria-label="Limits" data-testid="limits-popover">
      <div className={shared.head}>
        <span className={shared.sectionTitle}>Limits</span>
        <span className={shared.spacer} />
        <LimitsAge answer={limits.answer} now={now} prefix="Read " />
        <RefreshButton answer={limits.answer} onRefresh={limits.refresh} />
      </div>
      <LimitsRows answer={limits.answer} now={now} />
    </div>
  );
}

export function LimitsButton({ limits, now, className }: { limits: LimitsRead; now: Date; className?: string | undefined }): ReactElement {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const accounts = limits.answer?.accounts ?? [];

  useEffect(() => {
    if (!open) return;
    const close = (): void => setOpen(false);
    const outside = (event: MouseEvent): void => {
      if (event.target instanceof Node && wrap.current?.contains(event.target) !== true) close();
    };
    const key = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      close();
      button.current?.focus();
    };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", key);
    window.addEventListener("blur", close);
    return () => {
      document.removeEventListener("mousedown", outside);
      document.removeEventListener("keydown", key);
      window.removeEventListener("blur", close);
    };
  }, [open]);

  return (
    <div ref={wrap} className={`${styles.wrap} ${className ?? ""}`}>
      <button ref={button} type="button" className={styles.button} aria-haspopup="dialog" aria-expanded={open} aria-label="Limits per account" data-testid="limits-button" onClick={() => setOpen(!open)}>
        {accounts.map((account) => (
          <span key={account.id} className={styles.account} data-fit="account" data-testid="limits-block" data-account={account.id}>
            <span className={styles.name} title={account.name}>
              {account.name}
            </span>
            <AccountBrief account={account} now={now} testId="limits-brief" />
          </span>
        ))}
        {accounts.length === 0 && (
          <span className={styles.account} data-testid="limits-block">
            <span className={styles.name}>Limits</span>
            <span className={shared.brief}>{noAccounts(limits.answer).short}</span>
          </span>
        )}
        <span className={styles.more} data-fit="more" data-testid="limits-more" hidden />
        <CaretIcon size={12} />
      </button>
      {open && <Popover limits={limits} now={now} />}
    </div>
  );
}
