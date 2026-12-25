// The tables of the analysis database (docs/CONTRACTS.md "Analysis database").
//
// `MIGRATIONS[n]` brings a database of version n to n + 1. One that was in a release never changes: a change of the tables is one more at the end.
// Times are ISO 8601 in UTC, texts are UTF-8, a list or an object is JSON.

export const MIGRATIONS: readonly string[] = [
  `
  -- The facts of a session, as its copy was last counted. The columns are for sums and comparisons over sessions; details is all of it.
  CREATE TABLE session_facts (
    session TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    -- What they were counted from (the copy's files, how the session was started) and by which rules: another one means counting again.
    source TEXT NOT NULL,
    rules INTEGER NOT NULL,
    counted_at TEXT NOT NULL,
    started_at TEXT,
    ended_at TEXT,
    worked_ms INTEGER NOT NULL,
    waited_for_user_ms INTEGER NOT NULL,
    tokens_input INTEGER NOT NULL,
    tokens_output INTEGER NOT NULL,
    tokens_cache_read INTEGER NOT NULL,
    tokens_cache_write INTEGER NOT NULL,
    cost_usd REAL,
    turns INTEGER NOT NULL,
    user_words INTEGER NOT NULL,
    details TEXT NOT NULL CHECK (json_valid(details))
  ) STRICT;
  CREATE INDEX session_facts_by_time ON session_facts (started_at);

  -- Sessions whose facts were begun to be counted and did not come to an end: what from, by which rules, how often in a row.
  CREATE TABLE facts_tries (
    session TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    rules INTEGER NOT NULL,
    tries INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID;

  -- What the language stream found, in a session or in a document of the user's.
  CREATE TABLE language_finds (
    id INTEGER PRIMARY KEY,
    source_kind TEXT NOT NULL CHECK (source_kind IN ('session', 'document')),
    source_id TEXT NOT NULL,
    -- Its line in the transcript or the document.
    line INTEGER,
    said_at TEXT,
    type TEXT NOT NULL CHECK (type IN ('mistake', 'not-natural', 'not-accurate', 'could-be-richer', 'structure', 'style')),
    language TEXT NOT NULL,
    quote TEXT NOT NULL,
    context TEXT,
    -- The better wording; for a style, the pattern.
    finding TEXT NOT NULL,
    -- For whom, in what relation, to what purpose.
    situation TEXT,
    found_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX language_finds_by_source ON language_finds (source_kind, source_id);
  CREATE INDEX language_finds_by_type ON language_finds (type, said_at);

  -- Suggestions for the documents that say how to work. Nothing is applied by itself.
  CREATE TABLE suggestions (
    id INTEGER PRIMARY KEY,
    text TEXT NOT NULL,
    -- The project it is for; NULL: the whole workspace. And the document.
    project TEXT,
    document TEXT,
    optimised_for TEXT NOT NULL CHECK (optimised_for IN ('speed', 'effort', 'tokens')),
    -- Sessions, quotes, numbers.
    proof TEXT NOT NULL CHECK (json_valid(proof)),
    state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'accepted', 'refused')),
    made_at TEXT NOT NULL,
    decided_at TEXT
  ) STRICT;
  CREATE INDEX suggestions_by_state ON suggestions (state, made_at);

  -- How far each stream has read each session or document.
  CREATE TABLE progress (
    source_kind TEXT NOT NULL CHECK (source_kind IN ('session', 'document')),
    source_id TEXT NOT NULL,
    stream TEXT NOT NULL CHECK (stream IN ('facts', 'knowledge', 'language', 'work')),
    -- The last line read: where the next text goes on from (PreparedTextParams.from).
    read_through INTEGER NOT NULL DEFAULT 0,
    -- Which version of a document was read.
    version TEXT,
    state TEXT NOT NULL CHECK (state IN ('waiting', 'running', 'done', 'failed')),
    -- Runs in a row that did not come to an end, and what the last of them said.
    attempts INTEGER NOT NULL DEFAULT 0,
    failure TEXT,
    failed_at TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (source_kind, source_id, stream)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX progress_by_state ON progress (stream, state);
  `,
];

/** The version this app reads and writes. */
export const SCHEMA_VERSION = MIGRATIONS.length;
