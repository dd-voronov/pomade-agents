// Glyphs in Pomade's stroke language: 16px grid, 1.2px strokes, `currentColor`.

import type { ReactElement, ReactNode } from "react";

function Glyph({ size, stroke = 1.2, children }: { size: number; stroke?: number | undefined; children: ReactNode }): ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round">
        {children}
      </g>
    </svg>
  );
}

export interface IconProps {
  size?: number;
}

/** A glyph drawn small inside a control, with a heavier stroke so it reads at that size. */
export interface MarkProps extends IconProps {
  stroke?: number;
}

/** Stacked rows — the Sessions list. */
export function SessionsIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <rect x="2.5" y="3" width="11" height="3.5" rx="1" />
      <rect x="2.5" y="9.5" width="11" height="3.5" rx="1" />
    </Glyph>
  );
}

/** Two people — the Roster. */
export function RosterIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <circle cx="6" cy="5.5" r="2.2" />
      <path d="M2 13c0-2.2 1.8-3.8 4-3.8s4 1.6 4 3.8" />
      <path d="M10.4 3.6a2.2 2.2 0 0 1 0 3.9" />
      <path d="M11.8 9.6c1.3.5 2.2 1.8 2.2 3.4" />
    </Glyph>
  );
}

/** An unplugged connector — no host, or a host this build cannot talk to. */
export function UnpluggedIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M6 2v3M10 2v3" />
      <path d="M4 5h8v2.5a4 4 0 0 1-8 0z" />
      <path d="M8 11.5V14" />
    </Glyph>
  );
}

/** A chevron pointing right; turned down, it says a group is open. */
export function ChevronIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M6 4l4 4-4 4" />
    </Glyph>
  );
}

/** A forked branch — a session forked from another. */
export function ForkIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="11.5" cy="3.5" r="1.5" />
      <circle cx="8" cy="12.5" r="1.5" />
      <path d="M4.5 5v1.5c0 1 .8 1.5 1.75 1.5h3.5c.95 0 1.75-.5 1.75-1.5V5M8 8v3" />
    </Glyph>
  );
}

/** A stopwatch — an unattended run. */
export function TimerIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <circle cx="8" cy="9" r="4.75" />
      <path d="M8 6.5V9l1.75 1.25M6.5 1.75h3M8 1.75v2.5" />
    </Glyph>
  );
}

/** A note with a folded corner — the note under a row. */
export function NoteIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M3 3.5h10v6.5L10 13H3z" />
      <path d="M13 10h-3v3" />
    </Glyph>
  );
}

/** A cross — close. */
export function CloseIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </Glyph>
  );
}

/** A folder — a session's start folder. */
export function FolderIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M2 4.5c0-.6.4-1 1-1h3.2l1.5 1.5H13c.6 0 1 .4 1 1v6c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1z" />
    </Glyph>
  );
}

/** An "i" in a circle — a note about the session. */
export function InfoIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 7.25V11M8 5v.01" />
    </Glyph>
  );
}

/** A triangle with "!" — a change that did not go through. */
export function WarningIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M8 2.5l6 10.5H2z" />
      <path d="M8 6.5v3M8 11.25v.01" />
    </Glyph>
  );
}

/** A tick — checked. */
export function CheckIcon({ size = 16, stroke }: MarkProps): ReactElement {
  return (
    <Glyph size={size} stroke={stroke}>
      <path d="M3.5 8.5l3 3 6-7" />
    </Glyph>
  );
}

/** A dash — some of the rows checked. */
export function MixedIcon({ size = 16, stroke }: MarkProps): ReactElement {
  return (
    <Glyph size={size} stroke={stroke}>
      <path d="M4 8h8" />
    </Glyph>
  );
}

/** Three dots — a row's menu. */
export function MoreIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <circle cx="3.5" cy="8" r=".6" fill="currentColor" />
      <circle cx="8" cy="8" r=".6" fill="currentColor" />
      <circle cx="12.5" cy="8" r=".6" fill="currentColor" />
    </Glyph>
  );
}

/** A pencil — rename. */
export function PencilIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M3 13l.5-2.75L10.75 3l2.25 2.25L5.75 12.5z" />
    </Glyph>
  );
}

/** A folder with an arrow into it — move to a project. */
export function MoveIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M2 4.5h4l1.5 1.5H14v6.5H2z" />
      <path d="M6.5 9.25h3.5M8.5 7.75L10 9.25l-1.5 1.5" />
    </Glyph>
  );
}

/** A small chevron pointing down — a button that opens a menu. */
export function CaretIcon({ size = 12 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M4.5 6.5L8 10l3.5-3.5" />
    </Glyph>
  );
}

/** A box with an arrow out of it — open the session's tab. */
export function OpenIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M6 3.5H3.5v9h9V10" />
      <path d="M9 3.5h3.5V7" />
      <path d="M12.5 3.5L7.5 8.5" />
    </Glyph>
  );
}

/** A play mark — resume the session. */
export function ResumeIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M5.5 3.5v9l7-4.5z" />
    </Glyph>
  );
}

/** A magnifier — search. */
export function SearchIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <circle cx="7" cy="7" r="4.25" />
      <path d="M10.2 10.2L13.5 13.5" />
    </Glyph>
  );
}

/** A cog — the app's Settings. */
export function GearIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <circle cx="8" cy="8" r="2" />
      <path d="M6.86 3.24L6.93 1.59L9.07 1.59L9.14 3.24A4.9 4.9 0 0 1 10.56 3.82L11.77 2.71L13.29 4.23L12.18 5.44A4.9 4.9 0 0 1 12.76 6.86L14.41 6.93L14.41 9.07L12.76 9.14A4.9 4.9 0 0 1 12.18 10.56L13.29 11.77L11.77 13.29L10.56 12.18A4.9 4.9 0 0 1 9.14 12.76L9.07 14.41L6.93 14.41L6.86 12.76A4.9 4.9 0 0 1 5.44 12.18L4.23 13.29L2.71 11.77L3.82 10.56A4.9 4.9 0 0 1 3.24 9.14L1.59 9.07L1.59 6.93L3.24 6.86A4.9 4.9 0 0 1 3.82 5.44L2.71 4.23L4.23 2.71L5.44 3.82A4.9 4.9 0 0 1 6.86 3.24Z" />
    </Glyph>
  );
}

/** A chevron pointing left — back to the list. */
export function BackIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M10 4L6 8l4 4" />
    </Glyph>
  );
}

/** A plus — add one. */
export function PlusIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M8 3.5v9M3.5 8h9" />
    </Glyph>
  );
}

/** A bin — remove. */
export function TrashIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
    </Glyph>
  );
}

/** A page with lines — a document that opens in the editor. */
export function DocIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M4 2.5h5.5L12.5 5.5v8H4z" />
      <path d="M9.5 2.5v3h3M6 8.5h4.5M6 11h3" />
    </Glyph>
  );
}

/** A closed padlock — a setting that cannot be changed here. */
export function LockIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.25" />
      <path d="M5.5 7V5.25a2.5 2.5 0 0 1 5 0V7" />
    </Glyph>
  );
}

/** A key — an agent that is not logged in yet. */
export function KeyIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <circle cx="5.5" cy="10.5" r="2.5" />
      <path d="M7.3 8.7L13 3M11 5l1.5 1.5M9.5 6.5L11 8" />
    </Glyph>
  );
}

/** A terminal window — an agent tab. */
export function TerminalIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M4.75 6.5L6.75 8l-2 1.5M8.25 10h3" />
    </Glyph>
  );
}

/** An eye struck through — an agent left out of Pomade's "+" menu. */
export function EyeOffIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M2.5 8s2-3.75 5.5-3.75S13.5 8 13.5 8 11.5 11.75 8 11.75 2.5 8 2.5 8z" />
      <circle cx="8" cy="8" r="1.6" />
      <path d="M3 13L13 3" />
    </Glyph>
  );
}

/** An arrow round — read again. */
export function RefreshIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M13 8a5 5 0 1 1-1.6-3.7" />
      <path d="M13 2.75V5.5h-2.75" />
    </Glyph>
  );
}

/** A person — a session the user works in. */
export function PersonIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <circle cx="8" cy="5.25" r="2.5" />
      <path d="M3.25 13.25c0-2.5 2.1-4 4.75-4s4.75 1.5 4.75 4" />
    </Glyph>
  );
}

/** A ship's wheel — a session Crew runs. */
export function WheelIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <circle cx="8" cy="8" r="4" />
      <circle cx="8" cy="8" r="1" />
      <path d="M8 1.25V7M8 9v5.75M1.25 8H7M9 8h5.75M3.25 3.25l4 4M8.75 8.75l4 4M12.75 3.25l-4 4M7.25 8.75l-4 4" />
    </Glyph>
  );
}

/** Code brackets — a session a script started. */
export function ScriptIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M4.75 4.75L1.5 8l3.25 3.25M11.25 4.75L14.5 8l-3.25 3.25M9.25 3.5l-2.5 9" />
    </Glyph>
  );
}

/** A flask — a session that is a test. */
export function FlaskIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M6 2h4M6.75 2v4.25L3 12.5c-.4.8.1 1.5 1 1.5h8c.9 0 1.4-.7 1-1.5L9.25 6.25V2M4.75 10h6.5" />
    </Glyph>
  );
}

/** A line with its points — Analysis. */
export function AnalysisIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M2.5 13.5h11M4.6 9l1.9-2.1M8.4 7l1.5 1.3M11.3 7.8l1.3-3" />
      <circle cx="3.8" cy="9.9" r="1.2" />
      <circle cx="7.4" cy="6" r="1.2" />
      <circle cx="10.8" cy="9" r="1.2" />
      <circle cx="13" cy="3.7" r="1.2" />
    </Glyph>
  );
}

/** A flag — marked as wrong. */
export function FlagIcon({ size = 14 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M4 14V2.5M4 3h8l-1.8 2.75L12 8.5H4" />
    </Glyph>
  );
}

/** Two sheets — copy. */
export function CopyIcon({ size = 14 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.2" />
      <path d="M3.5 10.5h-.3c-.4 0-.7-.3-.7-.7V3.2c0-.4.3-.7.7-.7h6.6c.4 0 .7.3.7.7v.3" />
    </Glyph>
  );
}

/** An arrow into a tray — drop a document here. */
export function DropIcon({ size = 14 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M8 2.5v7M5.25 7L8 9.75 10.75 7M2.75 10.5v2c0 .55.45 1 1 1h8.5c.55 0 1-.45 1-1v-2" />
    </Glyph>
  );
}

/** An arrow to the right — what one thing becomes. */
export function ArrowIcon({ size = 12 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M2.5 8h11M9.5 4l4 4-4 4" />
    </Glyph>
  );
}

/** A hash — a topic of the graph. */
export function TopicIcon({ size = 12 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M6.5 2.5L5 13.5M11 2.5L9.5 13.5M2.75 6h11M2.25 10h11" />
    </Glyph>
  );
}

/** Lines that get shorter — what a list shows. */
export function FilterIcon({ size = 16 }: IconProps): ReactElement {
  return (
    <Glyph size={size}>
      <path d="M2.5 4.5h11M4.75 8h6.5M6.75 11.5h2.5" />
    </Glyph>
  );
}
