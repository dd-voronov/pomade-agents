---
doc: docs/contracts/skills-and-settings.md
audience: engineers
holds: the skills catalog, the skill folders, linking a skill to an agent; the settings behind the sessions — which are watched, transcript folders, the archive
kind: reference
---

# Skills and session settings

Served by the backend; every method with its params and its answer, in one table: [published API](published-api.md).

## Skills

The skill folders and the skills catalog (ARCHITECTURE §3.4, §3.8), all shapes in
`src/shared/skills.ts`; `src/backend/settings/` keeps the folder list, `src/backend/roster/skills-catalog.ts`
reads the catalog, `src/backend/roster/skill-links.ts` makes and takes away links. The agent
page's Skills tab and **Add skill** read `skills.catalog` and switch links with `skills.link` /
`skills.unlink`; the Settings page (`src/ui/settings/`) reads it and changes the list.

**The folder list** — `settings.yaml`'s `skillFolders` (["Backend"](backend.md#backend)): workspace-relative POSIX
folders, each read with its subfolders. No key (or no file): `Agents/_shared/skills`,
`Knowledge/_skills` (`DEFAULT_SKILL_FOLDERS`); `[]` is no folders.

```ts
type SkillFolder = {
  path: string;                   // as listed
  state: "ok" | "missing";        // missing: no folder at the path
  skills: number;                 // the skills it holds, at any depth
  nested: boolean;                // some sit in a subfolder ("and its subfolders")
  links: number;                  // agents' skills/ links whose target lies in it
  agents: string[];               // whose links those are, roster order
};
type CatalogSkill = {
  name: string;                   // SKILL.md frontmatter `name`, else the folder's name
  folder: string;                 // the listed folder holding it
  path: string;                   // the skill's folder, workspace-relative
  description: string | null;     // SKILL.md frontmatter `description`
  agents: string[];               // agents whose skills/ links point at it, roster order
};
type AgentSkillEntry = {
  name: string;                   // the entry's name in skills/
  kind: "link" | "own";           // a symlink (on/off) or a real folder (the agent's own)
  target: string | null;          // a link's target, absolute, as the link names it; null: own
  targetPath: string | null;      // the target, symlinks resolved: workspace-relative inside it, else absolute; null: own, broken
  broken: boolean;                // nothing at the target
  folder: string | null;          // the listed folder the target lies in; null: own, or not listed
  listed: boolean;                // folder !== null
  targetFolder: string | null;    // the target's parent, as targetPath is written: where a link into a folder no longer listed groups
  description: string | null;     // SKILL.md frontmatter `description` of the own skill or the link's target; null: none, broken
};
type AgentSkills = { agent: string; dir: string; entries: AgentSkillEntry[] };   // dir: <config folder>/skills, absolute; entries by name
type SkillsCatalog = {
  epoch: string;                  // one backend run
  revision: number;               // counts changes of the folder list and the links made or taken away here
  folders: SkillFolder[];         // the list's order
  skills: CatalogSkill[];         // by folder, then path
  agents: AgentSkills[];          // every Claude Code agent that is not an orphan, roster order (built-in claude: ~/.claude/skills)
  foldersOff: string | null;      // why the list cannot be changed now; null while it can
};
type SetSkillFoldersResult = { ok: true; catalog: SkillsCatalog } | { ok: false; folder: string; reason: string };
type SkillLinkParams = { agent: string; name: string; target: string };   // target: workspace-relative or absolute
type SkillUnlinkParams = { agent: string; name: string };
type SkillLinkResult = { ok: true; target: string; catalog: SkillsCatalog } | { ok: false; reason: string };
                                  // target: absolute — the link made, or the one taken away (what Undo links again)
```

- **A skill** is a folder holding `SKILL.md`, at any depth of a listed folder (at most 8 deep);
  its own subfolders are not searched. Folders starting with `.` and `node_modules` are skipped;
  a symlinked folder is followed once (by real path). A skill reached through two listed
  folders belongs to the first.
- **Links** are matched by real path: a link points at a skill when both resolve to the same
  folder, and into a listed folder when its target resolves inside it — a broken one when the
  path it names lies inside it. Only folders and symlinks in `skills/` are entries; names
  starting with `.` are skipped. Codex has no `skills/`.
- **Read on request.** Every `skills.catalog` walks the listed folders and the agents' `skills/`
  folders anew: a skill or a link added or removed on disk shows on the next read. The frames
  read again on `skills.changed` and when the tab comes back into view.
- **`settings.setSkillFolders({ folders })`** replaces the whole list (Add, Remove and their Undo
  are each one call) and answers the catalog it makes. A folder is refused — nothing written,
  `{ ok: false, folder, reason }` — when it is the workspace itself, outside it (`..`, an
  absolute path elsewhere), `.pomade`, listed twice, inside a listed folder or around one; a
  folder new to the list also when it is not a folder now, or leads outside the workspace by
  its real path. An absolute path inside the workspace is taken workspace-relative. A folder
  already listed may be missing. `not-ready` with `foldersOff`'s words while the list cannot be
  changed; `io-error` when the file cannot be written. Removing a folder never touches a link.
- **`foldersOff`**: no workspace open, the app data folder unreadable, or `settings.yaml`
  unusable (not YAML, not a mapping, a malformed `adoptedAt` or `skillFolders`) — then the
  catalog reads the default folders and the file is never written over.

- **`skills.link({ agent, name, target })`** makes `<agent's skills/>/<name>` a symlink to
  `target`; **`skills.unlink({ agent, name })`** takes that symlink away. Both answer the catalog
  after the write. The rules (`skill-links.ts`): the write is only ever a direct child of the
  agent's own `skills/` — `name` is one path segment, not starting with `.`, at most 255
  characters; a `skills/` that is a symlink or not a folder is refused; a missing `skills/` is
  made by `link` (its parent must exist). Only symlinks: `unlink` refuses a real folder (an own
  skill) or a file, and never follows a link, so its target is untouched; `link` never replaces
  an entry. **The link's form:** relative to `skills/` when both it and the target lie in the
  workspace as Pomade names it (`../../_shared/skills/grill-me`, as the template's), else
  absolute (`~/.claude/skills/grill-me` → `<workspace>/Agents/_shared/skills/grill-me`). A
  refusal is `{ ok: false, reason }` with nothing written; `not-found` for an agent that is not
  a Claude Code agent of the roster (Codex, an orphan); `not-ready` without a workspace;
  `io-error` when the disk refuses.

**Change notice — `skills.changed`** `{ epoch, revision }`: published whenever the folder list
(or `foldersOff`) changes — through the app or by hand in `settings.yaml` — and after every link
`skills.link` / `skills.unlink` makes or takes away, so every open frame reads again. A link made
or removed by hand on disk is not announced: it shows on the next read.

## Session settings

The settings behind the sessions (`src/shared/session-settings.ts`), for the Settings page.

```ts
type SessionSettings = {
  off: string | null;                 // why none of it can be changed now; the archive is off then
  indexing: boolean;                  // the first walk of the transcripts still runs: every number may grow
  watch: "all" | "workspace";
  sessions: { all: number; workspace: number };   // how many sessions each choice lists, those hidden as empty left out
  folders: TranscriptFolder[];        // Claude Code's own, the folder agents' as one row, Codex's own, then the added ones as added
  archive: ArchiveState;
};
type TranscriptFolder = {
  path: string;                       // absolute; the folder agents' row: <workspace>/Agents/*/projects
  shown: string;                      // workspace-relative, from ~, or absolute: "~/.claude/projects"
  provider: "claude-code" | "codex";
  source: "agent" | "added";          // agent: always read; added: can be taken off
  agents: number;                     // how many agents' folders the row stands for; 0 for an added one
  found: boolean;                     // it is there now
  sessions: number;                   // the listed sessions read from it: those that leave the list with it
};
type ArchiveState = {
  on: boolean;
  afterDays: number;                  // 3
  oldEnough: number;                  // sessions old enough now, their originals still there; on or off
  archived: number;                   // sessions whose originals the app removed on this Mac and that are still away
  freedBytes: number;                 // what those took
  left: { id: string; reason: LeftReason; detail: string }[];   // those of oldEnough the last round left, with one plain sentence
  waiting: string | null;             // why nothing is archived now although it is on
};
type LeftReason = "in-use" | "recent" | "two-places" | "not-copied" | "copy-unreadable" | "not-in-copy" | "differs" | "unfamiliar" | "changed" | "not-removed";
type AddTranscriptFolderResult = { ok: true; path: string; settings: SessionSettings } | { ok: false; reason: string };
```

- **`settings.setWatch`** — "workspace" lists the sessions whose start folder, symlinks resolved, is the workspace or below it, and any
  that an agent tab holds, that runs now or that has a `crashedAt`. The others leave `sessions.list` (as removed) and every other read; a session with no start folder recorded is one of them.
- **`settings.addTranscriptFolder`** — `folder` is absolute, from `~`, or workspace-relative. A refusal writes nothing: "It is not the path of a
  folder.", "There is no such folder.", "It is not a folder.", "The app may not read it.", "There are no transcripts of Claude Code or
  Codex in it.", "Its transcripts are in its folder projects: add that one." (or `sessions`), "It holds transcripts of both Claude Code and Codex: add the
  folder of each.", "It is read already, as <folder>.", "It is inside <folder>, which is read already.", "It holds <folder>, which is
  read already.", "It is where the app keeps its own copies.", "It holds the app’s own copies of transcripts.". Its sessions join the list as they are read.
- **`settings.removeTranscriptFolder`** — `path` as `TranscriptFolder.path` has it; `not-found` when it is no added folder. Nothing on
  disk changes; its sessions leave the list.
- **`settings.setArchive`** — the first round starts at once when nothing is in the way (`waiting`), then every hour. The numbers follow with the event.
- All of them: `invalid-params` for a malformed call, `not-ready` with `off`'s words, `io-error` when the file cannot be written.
- **Change notice — `sessionSettings.changed`** `{ epoch, revision }`: a setting changed, through the app or by hand in the file, or a round
  of the archive did something. The counts move with the sessions: ask again on `sessions.changed` too.
