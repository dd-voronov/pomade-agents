// Settings › Accounts and Settings › Models by difficulty (ARCHITECTURE §3.10): an account's name and its
// switch "Allow automatic starts"; the model of each level and what a start would get right now — the
// answer of `models.choose`, never worked out here. No app asks by level, which the section says.

import { useEffect, useRef, useState, type ReactElement } from "react";

import type { LimitAccount } from "../../shared/limits.ts";
import { ACCOUNT_NAME_MAX, LEVELS, LEVEL_MODELS, LEVEL_NAMES, MODEL_NAMES, isLevelModel, type Level, type LevelModel, type ModelSettings } from "../../shared/model-choice.ts";
import { CaretIcon, PencilIcon } from "../core/icons.tsx";
import { Switch } from "../core/Switch.tsx";
import { LEVEL_HINTS, accountText, noAccountsText, startNow } from "./model-choice-copy.ts";
import styles from "./ModelChoice.module.css";
import page from "./SettingsPage.module.css";

export interface ModelChoiceProps {
  /** `null` until the first answer. */
  settings: ModelSettings | null;
  now: Date;
  /** `name` empty: the automatic one again. */
  onRename: (account: string, name: string) => void;
  onAutomatic: (account: string, on: boolean) => void;
  onLevelModel: (level: Level, model: LevelModel) => void;
}

export function ModelChoice({ settings, now, onRename, onAutomatic, onLevelModel }: ModelChoiceProps): ReactElement {
  const accounts = settings?.limits.accounts ?? [];
  const locked = settings === null || settings.off !== null;
  const only = accounts.every((account) => account.provider === "claude") ? "Claude accounts" : "accounts";
  return (
    <>
      <section className={styles.section} data-testid="accounts">
        <div className={styles.head}>
          <h2>Accounts</h2>
          <span>Allow automatic starts</span>
        </div>
        <p className={page.hint}>The {only} your agents are signed in to. An app that asks where to start an agent gets only accounts that are switched on. The first Claude account starts on, a later one off.</p>
        <div className={page.block}>
          {accounts.length === 0 ? (
            <p className={page.none} data-testid="no-accounts">
              {noAccountsText(settings?.limits ?? null)}
            </p>
          ) : (
            accounts.map((account) => (
              <AccountRow
                key={account.id}
                account={account}
                automatic={settings?.automatic[account.id] ?? null}
                locked={locked}
                onRename={(name) => onRename(account.id, name)}
                onAutomatic={(on) => onAutomatic(account.id, on)}
              />
            ))
          )}
        </div>
      </section>
      <section className={styles.section} data-testid="levels">
        <div className={styles.head}>
          <h2>
            Models by difficulty
            <span className={styles.chip} data-testid="levels-not-connected">
              Not connected yet
            </span>
          </h2>
          <span>A start right now</span>
        </div>
        <p className={page.hint}>This table has no effect: nothing in Pomade starts an agent by difficulty from here. Crew has its own levels of difficulty and decides which model each one gets.</p>
        <div className={page.block}>
          {settings === null ? (
            <p className={page.none}>Reading the settings…</p>
          ) : (
            LEVELS.map((level) => <LevelRow key={level} level={level} settings={settings} now={now} locked={locked} onModel={(model) => onLevelModel(level, model)} />)
          )}
        </div>
      </section>
    </>
  );
}

interface AccountRowProps {
  account: LimitAccount;
  /** `null`: it has no switch. */
  automatic: boolean | null;
  locked: boolean;
  onRename: (name: string) => void;
  onAutomatic: (on: boolean) => void;
}

function AccountRow({ account, automatic, locked, onRename, onAutomatic }: AccountRowProps): ReactElement {
  const [renaming, setRenaming] = useState(false);
  const pencil = useRef<HTMLButtonElement>(null);
  /** Closed from the keyboard: the focus goes back to where it came from. */
  const refocus = useRef(false);
  useEffect(() => {
    if (renaming || !refocus.current) return;
    refocus.current = false;
    pencil.current?.focus();
  }, [renaming]);

  const close = (name: string | null, byKey: boolean): void => {
    refocus.current = byKey;
    setRenaming(false);
    if (name !== null && name !== account.name) onRename(name);
  };
  const text = accountText(account);
  const agents = account.agents.join(", ");
  return (
    <div className={styles.account} data-testid="account" data-account={account.id}>
      <div className={styles.name}>
        {renaming ? (
          <NameInput name={account.name} onClose={close} />
        ) : (
          <>
            <b title={account.name} data-testid="account-name">
              {account.name}
            </b>
            <button ref={pencil} type="button" className={styles.pencil} disabled={locked} title="Rename" aria-label={`Rename ${account.name}`} data-testid="account-rename" onClick={() => setRenaming(true)}>
              <PencilIcon size={12} />
            </button>
          </>
        )}
      </div>
      <div className={styles.meta}>
        <div title={text}>{text}</div>
        <div className={styles.faint} title={agents}>
          {agents}
        </div>
      </div>
      {automatic !== null && (
        <Switch
          on={automatic}
          disabled={locked}
          title={automatic ? "Other apps may start agents on this account" : "Other apps are not offered this account"}
          label={`Allow automatic starts on ${account.name}`}
          testId="account-automatic"
          onChange={onAutomatic}
        />
      )}
    </div>
  );
}

/** Enter and leaving the field save, Escape does not; `onClose` is called once, with the name or `null`. */
function NameInput({ name, onClose }: { name: string; onClose: (name: string | null, byKey: boolean) => void }): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const closed = useRef(false);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const close = (value: string | null, byKey: boolean): void => {
    if (closed.current) return;
    closed.current = true;
    onClose(value, byKey);
  };
  return (
    <input
      ref={input}
      className={styles.input}
      defaultValue={name}
      maxLength={ACCOUNT_NAME_MAX}
      aria-label="Account name"
      data-testid="account-name-input"
      onBlur={(e) => close(e.currentTarget.value.trim(), false)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
        // The focus moves to the pencil within this very press, which would click it.
        e.preventDefault();
        close(e.key === "Enter" ? e.currentTarget.value.trim() : null, true);
      }}
    />
  );
}

interface LevelRowProps {
  level: Level;
  settings: ModelSettings;
  now: Date;
  locked: boolean;
  onModel: (model: LevelModel) => void;
}

function LevelRow({ level, settings, now, locked, onModel }: LevelRowProps): ReactElement {
  const choice = settings.now[level];
  const { text, why, bad } = startNow(choice, level, settings.levels, settings.limits.accounts, now);
  return (
    <div className={styles.level} data-testid={`level-${level}`}>
      <div>
        <b>{LEVEL_NAMES[level]}</b>
        <div className={styles.faint}>{LEVEL_HINTS[level]}</div>
      </div>
      <span className={styles.select}>
        <select
          value={settings.levels[level]}
          disabled={locked}
          aria-label={`Model for ${LEVEL_NAMES[level]}`}
          data-testid="level-model"
          onChange={(e) => {
            if (isLevelModel(e.target.value)) onModel(e.target.value);
          }}
        >
          {LEVEL_MODELS.map((model) => (
            <option key={model} value={model}>
              {MODEL_NAMES[model]}
            </option>
          ))}
        </select>
        <CaretIcon />
      </span>
      <div className={styles.now} data-bad={bad ? "" : undefined} title={choice.reason} data-testid="level-now">
        <div>{text}</div>
        {why !== "" && <div className={styles.faint}>{why}</div>}
      </div>
    </div>
  );
}
