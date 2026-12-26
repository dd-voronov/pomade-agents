// The tables of the analysis database (docs/contracts/analysis.md "Analysis database").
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

  -- What the language stream found, in a session or in a document of the user's.
  CREATE TABLE language_finds (
    id INTEGER PRIMARY KEY,
    piece INTEGER NOT NULL REFERENCES pieces (id),
    source_kind TEXT NOT NULL CHECK (source_kind IN ('session', 'document')),
    source_id TEXT NOT NULL,
    -- Its line in the transcript or the document.
    line INTEGER,
    said_at TEXT,
    type TEXT NOT NULL CHECK (type IN ('mistake', 'not-natural', 'not-accurate', 'could-be-richer', 'structure', 'style')),
    language TEXT NOT NULL,
    quote TEXT NOT NULL,
    -- What the user wrote around it.
    context TEXT,
    -- The better wording; for a style, the pattern.
    finding TEXT NOT NULL,
    -- For whom, in what relation, to what purpose.
    situation TEXT,
    -- What it is one case of, in the same few words each time.
    habit TEXT,
    -- Where else in the piece the same is: a list of { quote, line }.
    also TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(also)),
    -- An agent's words that the user replaced or cut, and whether that made the text better or worse.
    draft TEXT,
    draft_change TEXT CHECK (draft_change IN ('better', 'worse', 'neither')),
    found_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX language_finds_by_source ON language_finds (source_kind, source_id);
  CREATE INDEX language_finds_by_type ON language_finds (type, said_at);

  -- How many words of the user's own the language stream has read, by day and script (latin, cyrillic, other): what its finds are a rate of.
  CREATE TABLE language_words (
    piece INTEGER NOT NULL REFERENCES pieces (id),
    -- NULL: not known.
    day TEXT,
    script TEXT NOT NULL,
    words INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX language_words_by_piece ON language_words (piece);

  -- Each version of a document of the user's, by its words: it is read once, whatever its file is called later, and as it was then.
  CREATE TABLE documents (
    version TEXT PRIMARY KEY,
    -- Its source_id: the file's name.
    name TEXT NOT NULL,
    text TEXT NOT NULL,
    written_at TEXT NOT NULL,
    seen_at TEXT NOT NULL
  ) STRICT;
  CREATE INDEX documents_by_name ON documents (name);

  -- Suggestions for how to work. Nothing is applied by itself: the user says what became of each.
  CREATE TABLE suggestions (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    -- The rule, as it could stand in a document.
    text TEXT NOT NULL,
    why TEXT NOT NULL,
    -- The project it is for; NULL: everywhere.
    project TEXT,
    strength TEXT NOT NULL CHECK (strength IN ('strong', 'fair', 'weak')),
    optimised_for TEXT NOT NULL CHECK (optimised_for IN ('speed', 'effort', 'tokens')),
    -- A list of objects, each with the session it is from: quotes, numbers.
    proof TEXT NOT NULL CHECK (json_valid(proof)),
    -- Earlier suggestions much like it, each with what makes this one another.
    unlike TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(unlike)),
    -- Whose work it is: its run, its skill, what it cost.
    work INTEGER REFERENCES work (id),
    made_at TEXT NOT NULL,
    -- What the last step that was not taken back made of it.
    state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'accepted', 'applied', 'refused'))
  ) STRICT;
  CREATE INDEX suggestions_by_state ON suggestions (state, made_at);

  -- What the user made of a suggestion, one step after another. A step taken back stays, with its date.
  CREATE TABLE suggestion_steps (
    id INTEGER PRIMARY KEY,
    suggestion INTEGER NOT NULL REFERENCES suggestions (id),
    state TEXT NOT NULL CHECK (state IN ('accepted', 'applied', 'refused')),
    -- With accepted: the user's own wording; NULL: the agent's.
    text TEXT,
    -- With refused.
    reason TEXT,
    in_docs INTEGER NOT NULL DEFAULT 0,
    at TEXT NOT NULL,
    taken_back_at TEXT
  ) STRICT;
  CREATE INDEX suggestion_steps_by_suggestion ON suggestion_steps (suggestion);

  -- The sessions the stream work looked at or is about to, in the order they came to a project: line is what progress and pieces count.
  -- One that became Done again with something new is there again.
  CREATE TABLE looked_sessions (
    project TEXT NOT NULL,
    line INTEGER NOT NULL,
    session TEXT NOT NULL,
    -- The copy's transcript, and when the session became Done, as they were then.
    version TEXT NOT NULL,
    done_at TEXT NOT NULL,
    added_at TEXT NOT NULL,
    PRIMARY KEY (project, line)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX looked_sessions_by_session ON looked_sessions (session);

  -- What the app keeps for itself: since when it analyses by itself (since).
  CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT, WITHOUT ROWID;

  -- How far each stream has read each source: a session, a document of the user's, or a project over all its sessions.
  CREATE TABLE progress (
    source_kind TEXT NOT NULL CHECK (source_kind IN ('session', 'document', 'project')),
    source_id TEXT NOT NULL,
    stream TEXT NOT NULL CHECK (stream IN ('facts', 'knowledge', 'language', 'work')),
    -- With facts, which the app counts itself, version is what they were counted from, or tried to be, and attempts holds a try that goes on too.
    -- The last line read: where the next text goes on from (PreparedTextParams.from).
    read_through INTEGER NOT NULL DEFAULT 0,
    -- The source as it was looked at last: another version may hold something new. NULL: never looked at.
    version TEXT,
    -- unopened: never opened, or that failed; open: it has pieces that are not done; read: nothing is left of that version;
    -- skipped: that version was not worth it (reason).
    state TEXT NOT NULL DEFAULT 'unopened' CHECK (state IN ('unopened', 'open', 'read', 'skipped')),
    reason TEXT,
    read_at TEXT,
    -- Asked for by hand and not read since.
    asked_at TEXT,
    -- How often in a row it could not be opened, in which run last, and why. failed: not tried again by itself.
    attempts INTEGER NOT NULL DEFAULT 0,
    failed_run INTEGER,
    failure TEXT,
    failed INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (source_kind, source_id, stream)
  ) STRICT, WITHOUT ROWID;

  -- What an agent is given of a source at one go. Their numbers count over all the times the source was read.
  CREATE TABLE pieces (
    id INTEGER PRIMARY KEY,
    source_kind TEXT NOT NULL,
    source_id TEXT NOT NULL,
    stream TEXT NOT NULL,
    number INTEGER NOT NULL,
    -- The text it was cut from: the lines after read_from up to read_through, by the rules of then, as its part-th piece.
    read_from INTEGER NOT NULL,
    read_through INTEGER NOT NULL,
    rules INTEGER NOT NULL,
    -- The source as it was then (progress.version).
    version TEXT NOT NULL,
    part INTEGER NOT NULL,
    parts INTEGER NOT NULL,
    line_from INTEGER NOT NULL,
    line_through INTEGER NOT NULL,
    tokens INTEGER NOT NULL,
    -- The step it waits for; NULL: all are done.
    step TEXT,
    -- Of the knowledge stream: which run over this piece the graph knows its finds by, and the entities its finds name that the graph lacked.
    graph_run INTEGER,
    entities TEXT CHECK (json_valid(entities)),
    -- As in progress, of the step it waits for. One that was stopped counts too, but failed_run is only of one given up.
    attempts INTEGER NOT NULL DEFAULT 0,
    failed_run INTEGER,
    failure TEXT,
    failed INTEGER NOT NULL DEFAULT 0,
    made_at TEXT NOT NULL,
    done_at TEXT,
    UNIQUE (source_kind, source_id, stream, number)
  ) STRICT;

  -- The user asked to read a source once more from its beginning: the pieces up to after_piece are of the readings before.
  CREATE TABLE rereads (
    source_kind TEXT NOT NULL,
    source_id TEXT NOT NULL,
    stream TEXT NOT NULL,
    after_piece INTEGER NOT NULL,
    asked_at TEXT NOT NULL,
    PRIMARY KEY (source_kind, source_id, stream, after_piece)
  ) STRICT, WITHOUT ROWID;

  -- One go of an agent at the sources that wait.
  CREATE TABLE runs (
    id INTEGER PRIMARY KEY,
    -- The session of the agent that leads it; NULL: not known.
    session TEXT,
    streams TEXT NOT NULL CHECK (json_valid(streams)),
    options TEXT NOT NULL CHECK (json_valid(options)),
    -- Only these sources: those that were named, or all that waited when it began; NULL: whatever is due.
    only_sources TEXT CHECK (json_valid(only_sources)),
    -- How many it takes at most; NULL: all of only_sources.
    most INTEGER,
    started_at TEXT NOT NULL,
    heard_at TEXT NOT NULL,
    ended_at TEXT,
    ended_how TEXT CHECK (ended_how IN ('ended', 'closed', 'silent'))
  ) STRICT;
  CREATE INDEX runs_by_session ON runs (session);

  -- The sources a run took: no other run takes them while it goes on.
  CREATE TABLE run_sources (
    run INTEGER NOT NULL REFERENCES runs (id),
    source_kind TEXT NOT NULL,
    source_id TEXT NOT NULL,
    taken_at TEXT NOT NULL,
    PRIMARY KEY (run, source_kind, source_id)
  ) STRICT, WITHOUT ROWID;

  -- A step of a piece, given to an agent.
  CREATE TABLE work (
    id INTEGER PRIMARY KEY,
    piece INTEGER NOT NULL REFERENCES pieces (id),
    step TEXT NOT NULL,
    run INTEGER NOT NULL REFERENCES runs (id),
    -- given: an agent has it; writing: its result is taken and goes into a place outside this file; failed: the agent gave it up;
    -- stopped: the agent was gone.
    state TEXT NOT NULL CHECK (state IN ('given', 'writing', 'done', 'failed', 'stopped')),
    given_at TEXT NOT NULL,
    ended_at TEXT,
    failure TEXT,
    -- While writing: what is to be written.
    result TEXT CHECK (json_valid(result)),
    -- The version of the skill it was done by, as the agent says, and what its agent spent, once that is known.
    skill TEXT,
    spent TEXT CHECK (json_valid(spent))
  ) STRICT;
  -- Nobody gets what another has, and nothing is done twice.
  CREATE UNIQUE INDEX work_held_once ON work (piece) WHERE state IN ('given', 'writing');
  CREATE UNIQUE INDEX work_done_once ON work (piece, step) WHERE state = 'done';
  CREATE INDEX work_by_run ON work (run);

  -- Every find of the knowledge stream, dropped and repeated ones too: the graph keeps no words of a repeat.
  CREATE TABLE finds (
    id INTEGER PRIMARY KEY,
    piece INTEGER NOT NULL REFERENCES pieces (id),
    -- Its name in the piece: s1.
    find TEXT NOT NULL,
    type TEXT NOT NULL,
    text TEXT NOT NULL,
    quote TEXT NOT NULL,
    -- Its line in the transcript, and when that was said.
    line INTEGER NOT NULL,
    said_at TEXT,
    -- The find as it goes on to the graph.
    details TEXT NOT NULL CHECK (json_valid(details)),
    -- As it was found, when the review changed it.
    first_details TEXT CHECK (json_valid(first_details)),
    decision TEXT CHECK (decision IN ('keep', 'drop', 'same')),
    decision_reason TEXT,
    -- With same: the find of the piece that says it.
    same_as TEXT,
    verdict TEXT CHECK (verdict IN ('new', 'repeat', 'replaces', 'contradicts')),
    verdict_target TEXT,
    verdict_reason TEXT,
    -- The signal that holds it, and the graph's folder.
    signal TEXT,
    graph TEXT,
    found_at TEXT NOT NULL,
    UNIQUE (piece, find)
  ) STRICT;
  CREATE INDEX finds_by_type ON finds (type, said_at);
  CREATE INDEX finds_by_signal ON finds (signal);

  -- What the user marked as wrong: a find of a stream by its id, or a signal of a graph, which may be older than this file.
  CREATE TABLE marks (
    kind TEXT NOT NULL CHECK (kind IN ('knowledge', 'language', 'signal')),
    id TEXT NOT NULL,
    -- With signal: the graph's folder.
    graph TEXT NOT NULL DEFAULT '',
    note TEXT,
    marked_at TEXT NOT NULL,
    PRIMARY KEY (kind, id, graph)
  ) STRICT, WITHOUT ROWID;
  `,
  `
  -- The first of the works an agent was given together; its own id: it was given alone.
  ALTER TABLE work ADD COLUMN batch INTEGER;
  UPDATE work SET batch = id;
  CREATE INDEX work_by_batch ON work (batch);
  -- How much there was to read for it, estimated: by this what its agent took is shared out over a batch. NULL: the size of its piece.
  ALTER TABLE work ADD COLUMN tokens INTEGER;
  -- The model that did it, as its agent's transcript names it; NULL: not known.
  ALTER TABLE work ADD COLUMN model TEXT;
  -- What the run was started with in place of the settings: how many agents work at a time, and the models by step.
  ALTER TABLE runs ADD COLUMN agents INTEGER;
  ALTER TABLE runs ADD COLUMN models TEXT CHECK (json_valid(models));
  `,
  `
  -- Weak signs of the work stream that were not worth a suggestion yet: the next runs get them.
  CREATE TABLE notes (
    id INTEGER PRIMARY KEY,
    text TEXT NOT NULL,
    -- NULL: everywhere.
    project TEXT,
    -- The suggestion that should hold already and was not followed.
    about INTEGER REFERENCES suggestions (id),
    -- The suggestion that was made of it: it is closed.
    suggestion INTEGER REFERENCES suggestions (id),
    work INTEGER NOT NULL REFERENCES work (id),
    made_at TEXT NOT NULL
  ) STRICT;

  -- Each time a note was seen, the first one too, and each time a suggestion was seen again after it was made.
  CREATE TABLE sightings (
    id INTEGER PRIMARY KEY,
    note INTEGER REFERENCES notes (id),
    suggestion INTEGER REFERENCES suggestions (id),
    proof TEXT NOT NULL CHECK (json_valid(proof)),
    -- What the suggestion's strength was before, when this raised it.
    strength_before TEXT,
    work INTEGER NOT NULL REFERENCES work (id),
    seen_at TEXT NOT NULL,
    CHECK ((note IS NULL) <> (suggestion IS NULL))
  ) STRICT;
  CREATE INDEX sightings_by_note ON sightings (note);
  CREATE INDEX sightings_by_suggestion ON sightings (suggestion);
  `,
];

/** The version this app reads and writes. */
export const SCHEMA_VERSION = MIGRATIONS.length;
