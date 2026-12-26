-- An analysis database as the app 0.3.0 wrote it, with made-up sessions: finished runs, a step given up, a run that went on.
PRAGMA foreign_keys = OFF;
PRAGMA application_id = 1349479745;
PRAGMA user_version = 1;
CREATE TABLE session_facts (
    session TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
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
CREATE TABLE language_finds (
    id INTEGER PRIMARY KEY,
    piece INTEGER NOT NULL REFERENCES pieces (id),
    source_kind TEXT NOT NULL CHECK (source_kind IN ('session', 'document')),
    source_id TEXT NOT NULL,
    line INTEGER,
    said_at TEXT,
    type TEXT NOT NULL CHECK (type IN ('mistake', 'not-natural', 'not-accurate', 'could-be-richer', 'structure', 'style')),
    language TEXT NOT NULL,
    quote TEXT NOT NULL,
    context TEXT,
    finding TEXT NOT NULL,
    situation TEXT,
    habit TEXT,
    also TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(also)),
    draft TEXT,
    draft_change TEXT CHECK (draft_change IN ('better', 'worse', 'neither')),
    found_at TEXT NOT NULL
  ) STRICT;
CREATE TABLE language_words (
    piece INTEGER NOT NULL REFERENCES pieces (id),
    day TEXT,
    script TEXT NOT NULL,
    words INTEGER NOT NULL
  ) STRICT;
CREATE TABLE documents (
    version TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    text TEXT NOT NULL,
    written_at TEXT NOT NULL,
    seen_at TEXT NOT NULL
  ) STRICT;
CREATE TABLE suggestions (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    why TEXT NOT NULL,
    project TEXT,
    strength TEXT NOT NULL CHECK (strength IN ('strong', 'fair', 'weak')),
    optimised_for TEXT NOT NULL CHECK (optimised_for IN ('speed', 'effort', 'tokens')),
    proof TEXT NOT NULL CHECK (json_valid(proof)),
    unlike TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(unlike)),
    work INTEGER REFERENCES work (id),
    made_at TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'new' CHECK (state IN ('new', 'accepted', 'applied', 'refused'))
  ) STRICT;
CREATE TABLE suggestion_steps (
    id INTEGER PRIMARY KEY,
    suggestion INTEGER NOT NULL REFERENCES suggestions (id),
    state TEXT NOT NULL CHECK (state IN ('accepted', 'applied', 'refused')),
    text TEXT,
    reason TEXT,
    in_docs INTEGER NOT NULL DEFAULT 0,
    at TEXT NOT NULL,
    taken_back_at TEXT
  ) STRICT;
CREATE TABLE looked_sessions (
    project TEXT NOT NULL,
    line INTEGER NOT NULL,
    session TEXT NOT NULL,
    version TEXT NOT NULL,
    done_at TEXT NOT NULL,
    added_at TEXT NOT NULL,
    PRIMARY KEY (project, line)
  ) STRICT, WITHOUT ROWID;
CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT, WITHOUT ROWID;
CREATE TABLE progress (
    source_kind TEXT NOT NULL CHECK (source_kind IN ('session', 'document', 'project')),
    source_id TEXT NOT NULL,
    stream TEXT NOT NULL CHECK (stream IN ('facts', 'knowledge', 'language', 'work')),
    read_through INTEGER NOT NULL DEFAULT 0,
    version TEXT,
    state TEXT NOT NULL DEFAULT 'unopened' CHECK (state IN ('unopened', 'open', 'read', 'skipped')),
    reason TEXT,
    read_at TEXT,
    asked_at TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    failed_run INTEGER,
    failure TEXT,
    failed INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (source_kind, source_id, stream)
  ) STRICT, WITHOUT ROWID;
CREATE TABLE pieces (
    id INTEGER PRIMARY KEY,
    source_kind TEXT NOT NULL,
    source_id TEXT NOT NULL,
    stream TEXT NOT NULL,
    number INTEGER NOT NULL,
    read_from INTEGER NOT NULL,
    read_through INTEGER NOT NULL,
    rules INTEGER NOT NULL,
    version TEXT NOT NULL,
    part INTEGER NOT NULL,
    parts INTEGER NOT NULL,
    line_from INTEGER NOT NULL,
    line_through INTEGER NOT NULL,
    tokens INTEGER NOT NULL,
    step TEXT,
    graph_run INTEGER,
    entities TEXT CHECK (json_valid(entities)),
    attempts INTEGER NOT NULL DEFAULT 0,
    failed_run INTEGER,
    failure TEXT,
    failed INTEGER NOT NULL DEFAULT 0,
    made_at TEXT NOT NULL,
    done_at TEXT,
    UNIQUE (source_kind, source_id, stream, number)
  ) STRICT;
CREATE TABLE rereads (
    source_kind TEXT NOT NULL,
    source_id TEXT NOT NULL,
    stream TEXT NOT NULL,
    after_piece INTEGER NOT NULL,
    asked_at TEXT NOT NULL,
    PRIMARY KEY (source_kind, source_id, stream, after_piece)
  ) STRICT, WITHOUT ROWID;
CREATE TABLE runs (
    id INTEGER PRIMARY KEY,
    session TEXT,
    streams TEXT NOT NULL CHECK (json_valid(streams)),
    options TEXT NOT NULL CHECK (json_valid(options)),
    only_sources TEXT CHECK (json_valid(only_sources)),
    most INTEGER,
    started_at TEXT NOT NULL,
    heard_at TEXT NOT NULL,
    ended_at TEXT,
    ended_how TEXT CHECK (ended_how IN ('ended', 'closed', 'silent'))
  ) STRICT;
CREATE TABLE run_sources (
    run INTEGER NOT NULL REFERENCES runs (id),
    source_kind TEXT NOT NULL,
    source_id TEXT NOT NULL,
    taken_at TEXT NOT NULL,
    PRIMARY KEY (run, source_kind, source_id)
  ) STRICT, WITHOUT ROWID;
CREATE TABLE work (
    id INTEGER PRIMARY KEY,
    piece INTEGER NOT NULL REFERENCES pieces (id),
    step TEXT NOT NULL,
    run INTEGER NOT NULL REFERENCES runs (id),
    state TEXT NOT NULL CHECK (state IN ('given', 'writing', 'done', 'failed', 'stopped')),
    given_at TEXT NOT NULL,
    ended_at TEXT,
    failure TEXT,
    result TEXT CHECK (json_valid(result)),
    skill TEXT,
    spent TEXT CHECK (json_valid(spent))
  ) STRICT;
CREATE TABLE finds (
    id INTEGER PRIMARY KEY,
    piece INTEGER NOT NULL REFERENCES pieces (id),
    find TEXT NOT NULL,
    type TEXT NOT NULL,
    text TEXT NOT NULL,
    quote TEXT NOT NULL,
    line INTEGER NOT NULL,
    said_at TEXT,
    details TEXT NOT NULL CHECK (json_valid(details)),
    first_details TEXT CHECK (json_valid(first_details)),
    decision TEXT CHECK (decision IN ('keep', 'drop', 'same')),
    decision_reason TEXT,
    same_as TEXT,
    verdict TEXT CHECK (verdict IN ('new', 'repeat', 'replaces', 'contradicts')),
    verdict_target TEXT,
    verdict_reason TEXT,
    signal TEXT,
    graph TEXT,
    found_at TEXT NOT NULL,
    UNIQUE (piece, find)
  ) STRICT;
CREATE TABLE marks (
    kind TEXT NOT NULL CHECK (kind IN ('knowledge', 'language', 'signal')),
    id TEXT NOT NULL,
    graph TEXT NOT NULL DEFAULT '',
    note TEXT,
    marked_at TEXT NOT NULL,
    PRIMARY KEY (kind, id, graph)
  ) STRICT, WITHOUT ROWID;
CREATE INDEX session_facts_by_time ON session_facts (started_at);
CREATE INDEX language_finds_by_source ON language_finds (source_kind, source_id);
CREATE INDEX language_finds_by_type ON language_finds (type, said_at);
CREATE INDEX language_words_by_piece ON language_words (piece);
CREATE INDEX documents_by_name ON documents (name);
CREATE INDEX suggestions_by_state ON suggestions (state, made_at);
CREATE INDEX suggestion_steps_by_suggestion ON suggestion_steps (suggestion);
CREATE INDEX looked_sessions_by_session ON looked_sessions (session);
CREATE INDEX runs_by_session ON runs (session);
CREATE UNIQUE INDEX work_held_once ON work (piece) WHERE state IN ('given', 'writing');
CREATE UNIQUE INDEX work_done_once ON work (piece, step) WHERE state = 'done';
CREATE INDEX work_by_run ON work (run);
CREATE INDEX finds_by_type ON finds (type, said_at);
CREATE INDEX finds_by_signal ON finds (signal);
INSERT INTO language_finds (id, piece, source_kind, source_id, line, said_at, type, language, quote, context, finding, situation, habit, also, draft, draft_change, found_at) VALUES (1, 2, 'session', '0c080000-0000-4000-8000-000000000001', 3, '2026-11-20T09:03:00.000Z', 'style', 'en', 'The release still goes out on Fridays', 'Good. The release still goes out on Fridays, after the full test run, and never before it.', 'States the rule plainly', 'to an agent, giving a rule', NULL, '[]', NULL, NULL, '2026-11-21T00:00:00.000Z');
INSERT INTO language_finds (id, piece, source_kind, source_id, line, said_at, type, language, quote, context, finding, situation, habit, also, draft, draft_change, found_at) VALUES (2, 4, 'session', '0c080000-0000-4000-8000-000000000002', 3, '2026-11-20T09:03:00.000Z', 'style', 'en', 'The release still goes out on Fridays', 'Good. The release still goes out on Fridays, after the full test run, and never before it.', 'States the rule plainly', 'to an agent, giving a rule', NULL, '[]', NULL, NULL, '2026-11-21T00:00:00.000Z');
INSERT INTO language_words (piece, day, script, words) VALUES (2, '2026-11-20', 'latin', 42);
INSERT INTO language_words (piece, day, script, words) VALUES (4, '2026-11-20', 'latin', 42);
INSERT INTO meta (key, value) VALUES ('since', '2026-11-21T00:00:00.000Z');
INSERT INTO progress (source_kind, source_id, stream, read_through, version, state, reason, read_at, asked_at, attempts, failed_run, failure, failed, updated_at) VALUES ('session', '0c080000-0000-4000-8000-000000000001', 'knowledge', 4, '0732e5ef7032999803a23f53f7e6d4d0dcff3fbaf8fd1b0ec41bee98e21127de', 'read', NULL, '2026-11-21T00:00:00.000Z', NULL, 0, NULL, NULL, 0, '2026-11-21T00:00:00.000Z');
INSERT INTO progress (source_kind, source_id, stream, read_through, version, state, reason, read_at, asked_at, attempts, failed_run, failure, failed, updated_at) VALUES ('session', '0c080000-0000-4000-8000-000000000001', 'language', 0, '0732e5ef7032999803a23f53f7e6d4d0dcff3fbaf8fd1b0ec41bee98e21127de', 'open', NULL, '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', 0, NULL, NULL, 0, '2026-11-21T00:00:00.000Z');
INSERT INTO progress (source_kind, source_id, stream, read_through, version, state, reason, read_at, asked_at, attempts, failed_run, failure, failed, updated_at) VALUES ('session', '0c080000-0000-4000-8000-000000000002', 'knowledge', 4, '0732e5ef7032999803a23f53f7e6d4d0dcff3fbaf8fd1b0ec41bee98e21127de', 'read', NULL, '2026-11-21T00:00:00.000Z', NULL, 0, NULL, NULL, 0, '2026-11-21T00:00:00.000Z');
INSERT INTO progress (source_kind, source_id, stream, read_through, version, state, reason, read_at, asked_at, attempts, failed_run, failure, failed, updated_at) VALUES ('session', '0c080000-0000-4000-8000-000000000002', 'language', 4, '0732e5ef7032999803a23f53f7e6d4d0dcff3fbaf8fd1b0ec41bee98e21127de', 'read', NULL, '2026-11-21T00:00:00.000Z', NULL, 0, NULL, NULL, 0, '2026-11-21T00:00:00.000Z');
INSERT INTO progress (source_kind, source_id, stream, read_through, version, state, reason, read_at, asked_at, attempts, failed_run, failure, failed, updated_at) VALUES ('session', '0c080000-0000-4000-8000-000000000003', 'knowledge', 0, '0732e5ef7032999803a23f53f7e6d4d0dcff3fbaf8fd1b0ec41bee98e21127de', 'open', NULL, NULL, NULL, 0, NULL, NULL, 0, '2026-11-21T00:00:00.000Z');
INSERT INTO pieces (id, source_kind, source_id, stream, number, read_from, read_through, rules, version, part, parts, line_from, line_through, tokens, step, graph_run, entities, attempts, failed_run, failure, failed, made_at, done_at) VALUES (1, 'session', '0c080000-0000-4000-8000-000000000001', 'knowledge', 1, 0, 4, 1, '0732e5ef7032999803a23f53f7e6d4d0dcff3fbaf8fd1b0ec41bee98e21127de', 1, 1, 1, 4, 142, NULL, 1, '[{"id":"quizlab","name":"QuizLab","type":"app"}]', 0, NULL, NULL, 0, '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
INSERT INTO pieces (id, source_kind, source_id, stream, number, read_from, read_through, rules, version, part, parts, line_from, line_through, tokens, step, graph_run, entities, attempts, failed_run, failure, failed, made_at, done_at) VALUES (2, 'session', '0c080000-0000-4000-8000-000000000001', 'language', 1, 0, 4, 1, '0732e5ef7032999803a23f53f7e6d4d0dcff3fbaf8fd1b0ec41bee98e21127de', 1, 1, 1, 4, 142, NULL, NULL, NULL, 0, NULL, NULL, 0, '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
INSERT INTO pieces (id, source_kind, source_id, stream, number, read_from, read_through, rules, version, part, parts, line_from, line_through, tokens, step, graph_run, entities, attempts, failed_run, failure, failed, made_at, done_at) VALUES (3, 'session', '0c080000-0000-4000-8000-000000000002', 'knowledge', 1, 0, 4, 1, '0732e5ef7032999803a23f53f7e6d4d0dcff3fbaf8fd1b0ec41bee98e21127de', 1, 1, 1, 4, 142, NULL, NULL, '[]', 0, NULL, NULL, 0, '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
INSERT INTO pieces (id, source_kind, source_id, stream, number, read_from, read_through, rules, version, part, parts, line_from, line_through, tokens, step, graph_run, entities, attempts, failed_run, failure, failed, made_at, done_at) VALUES (4, 'session', '0c080000-0000-4000-8000-000000000002', 'language', 1, 0, 4, 1, '0732e5ef7032999803a23f53f7e6d4d0dcff3fbaf8fd1b0ec41bee98e21127de', 1, 1, 1, 4, 142, NULL, NULL, NULL, 0, NULL, NULL, 0, '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z');
INSERT INTO pieces (id, source_kind, source_id, stream, number, read_from, read_through, rules, version, part, parts, line_from, line_through, tokens, step, graph_run, entities, attempts, failed_run, failure, failed, made_at, done_at) VALUES (5, 'session', '0c080000-0000-4000-8000-000000000003', 'knowledge', 1, 0, 4, 1, '0732e5ef7032999803a23f53f7e6d4d0dcff3fbaf8fd1b0ec41bee98e21127de', 1, 1, 1, 4, 142, 'extract', NULL, NULL, 1, 3, 'no luck', 0, '2026-11-21T00:00:00.000Z', NULL);
INSERT INTO pieces (id, source_kind, source_id, stream, number, read_from, read_through, rules, version, part, parts, line_from, line_through, tokens, step, graph_run, entities, attempts, failed_run, failure, failed, made_at, done_at) VALUES (6, 'session', '0c080000-0000-4000-8000-000000000001', 'language', 2, 0, 4, 1, '0732e5ef7032999803a23f53f7e6d4d0dcff3fbaf8fd1b0ec41bee98e21127de', 1, 1, 1, 4, 142, 'language', NULL, NULL, 0, NULL, NULL, 0, '2026-11-21T00:00:00.000Z', NULL);
INSERT INTO rereads (source_kind, source_id, stream, after_piece, asked_at) VALUES ('session', '0c080000-0000-4000-8000-000000000001', 'language', 1, '2026-11-21T00:00:00.000Z');
INSERT INTO runs (id, session, streams, options, only_sources, most, started_at, heard_at, ended_at, ended_how) VALUES (1, NULL, '["knowledge","language"]', '{}', NULL, 10, '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', 'ended');
INSERT INTO runs (id, session, streams, options, only_sources, most, started_at, heard_at, ended_at, ended_how) VALUES (2, NULL, '["knowledge","language"]', '{}', NULL, 10, '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', 'ended');
INSERT INTO runs (id, session, streams, options, only_sources, most, started_at, heard_at, ended_at, ended_how) VALUES (3, '0c080000-0000-4000-8000-0000000000aa', '["knowledge"]', '{}', NULL, 10, '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', 'ended');
INSERT INTO runs (id, session, streams, options, only_sources, most, started_at, heard_at, ended_at, ended_how) VALUES (4, '0c080000-0000-4000-8000-0000000000aa', '["language"]', '{}', '[{"kind":"session","id":"0c080000-0000-4000-8000-000000000001"}]', 10, '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', NULL, NULL);
INSERT INTO run_sources (run, source_kind, source_id, taken_at) VALUES (1, 'session', '0c080000-0000-4000-8000-000000000001', '2026-11-21T00:00:00.000Z');
INSERT INTO run_sources (run, source_kind, source_id, taken_at) VALUES (2, 'session', '0c080000-0000-4000-8000-000000000002', '2026-11-21T00:00:00.000Z');
INSERT INTO run_sources (run, source_kind, source_id, taken_at) VALUES (3, 'session', '0c080000-0000-4000-8000-000000000003', '2026-11-21T00:00:00.000Z');
INSERT INTO run_sources (run, source_kind, source_id, taken_at) VALUES (4, 'session', '0c080000-0000-4000-8000-000000000001', '2026-11-21T00:00:00.000Z');
INSERT INTO work (id, piece, step, run, state, given_at, ended_at, failure, result, skill, spent) VALUES (1, 1, 'extract', 1, 'done', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', NULL, NULL, '2', '{"tokens":{"input":1000,"output":200,"cacheRead":9000,"cacheWrite":30},"costUsd":0.5}');
INSERT INTO work (id, piece, step, run, state, given_at, ended_at, failure, result, skill, spent) VALUES (2, 1, 'review', 1, 'done', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', NULL, NULL, NULL, NULL);
INSERT INTO work (id, piece, step, run, state, given_at, ended_at, failure, result, skill, spent) VALUES (3, 1, 'merge', 1, 'done', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', NULL, NULL, NULL, NULL);
INSERT INTO work (id, piece, step, run, state, given_at, ended_at, failure, result, skill, spent) VALUES (4, 2, 'language', 1, 'done', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', NULL, NULL, NULL, NULL);
INSERT INTO work (id, piece, step, run, state, given_at, ended_at, failure, result, skill, spent) VALUES (5, 3, 'extract', 2, 'done', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', NULL, NULL, NULL, NULL);
INSERT INTO work (id, piece, step, run, state, given_at, ended_at, failure, result, skill, spent) VALUES (6, 4, 'language', 2, 'done', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', NULL, NULL, NULL, NULL);
INSERT INTO work (id, piece, step, run, state, given_at, ended_at, failure, result, skill, spent) VALUES (7, 5, 'extract', 3, 'failed', '2026-11-21T00:00:00.000Z', '2026-11-21T00:00:00.000Z', 'no luck', NULL, NULL, NULL);
INSERT INTO work (id, piece, step, run, state, given_at, ended_at, failure, result, skill, spent) VALUES (8, 6, 'language', 4, 'given', '2026-11-21T00:00:00.000Z', NULL, NULL, NULL, NULL, NULL);
INSERT INTO finds (id, piece, find, type, text, quote, line, said_at, details, first_details, decision, decision_reason, same_as, verdict, verdict_target, verdict_reason, signal, graph, found_at) VALUES (1, 1, 's1', 'preference', 'The questions of a quiz are read aloud before its answers show.', 'Every question of the quiz should be read aloud', 1, '2026-11-20T09:01Z', '{"id":"s1","type":"preference","text":"The questions of a quiz are read aloud before its answers show.","confidence":"high","about":["quizlab"],"involves":[],"said":"2026-11-20T09:01Z","quote":"Every question of the quiz should be read aloud"}', '{"id":"s1","type":"preference","text":"Questions of a quiz are read aloud before the answers show.","confidence":"high","about":["quizlab"],"involves":[],"said":"2026-11-20T09:01Z","quote":"Every question of the quiz should be read aloud"}', 'keep', NULL, NULL, 'new', NULL, NULL, 'sig-000001', '/Users/me/workspace/graph', '2026-11-21T00:00:00.000Z');
INSERT INTO finds (id, piece, find, type, text, quote, line, said_at, details, first_details, decision, decision_reason, same_as, verdict, verdict_target, verdict_reason, signal, graph, found_at) VALUES (2, 1, 's2', 'decision', 'QuizLab is released on Fridays, after the full test run.', 'The release still goes out on Fridays … never before it', 3, '2026-11-20T09:03Z', '{"id":"s2","type":"decision","text":"QuizLab is released on Fridays, after the full test run.","confidence":"high","about":["quizlab"],"involves":[],"said":"2026-11-20T09:03Z","quote":"The release still goes out on Fridays … never before it"}', NULL, 'drop', 'It is in the docs already', NULL, NULL, NULL, NULL, NULL, NULL, '2026-11-21T00:00:00.000Z');
