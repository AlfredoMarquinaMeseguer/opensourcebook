-- What is asked and answered in a practice (engine/docs/practice.md, "Progress"). The practice itself, with its
-- concepts and links, is its output; everything here belongs to that output and goes with it. Where a concept stands is
-- never stored: it is replayed from practice_answers and practice_skips, by the rule and the numbers kept in practices.
CREATE TABLE IF NOT EXISTS practices (
  output_id TEXT PRIMARY KEY REFERENCES outputs(id) ON DELETE CASCADE,
  rule TEXT NOT NULL,           -- the progression rule's id
  params_json TEXT NOT NULL,    -- { rule, pick }: every number it began with, so new defaults never move anyone
  current_id TEXT,              -- the question picked and not answered yet, so every client shows the same one
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- One turn of the person's agent writing questions. How it is going is its job's to say.
CREATE TABLE IF NOT EXISTS practice_batches (
  id TEXT PRIMARY KEY,
  output_id TEXT NOT NULL REFERENCES outputs(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  job_id TEXT,
  targets_json TEXT NOT NULL,   -- what each question is written for
  created_at TEXT NOT NULL,
  UNIQUE (output_id, number)
);
CREATE TABLE IF NOT EXISTS practice_questions (
  id TEXT PRIMARY KEY,
  output_id TEXT NOT NULL REFERENCES outputs(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL REFERENCES practice_batches(id) ON DELETE CASCADE,
  slot INTEGER NOT NULL,        -- which of the batch's targets it is for
  question_json TEXT NOT NULL,  -- a quiz question, so every kind's fields, checks and grading are the quiz's
  track TEXT NOT NULL,
  level_intended INTEGER NOT NULL,
  level_reason TEXT NOT NULL,
  target TEXT NOT NULL,         -- the concept it was written for
  concepts_json TEXT NOT NULL,  -- every concept it uses
  links_json TEXT NOT NULL,     -- every link it uses
  details_json TEXT NOT NULL,   -- what each of those concepts was said to be when it was written
  created_at TEXT NOT NULL,
  UNIQUE (batch_id, slot)
);
CREATE INDEX IF NOT EXISTS practice_questions_output ON practice_questions (output_id);
-- A question is answered once, and never asked again.
CREATE TABLE IF NOT EXISTS practice_answers (
  id TEXT PRIMARY KEY,
  output_id TEXT NOT NULL REFERENCES outputs(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL UNIQUE REFERENCES practice_questions(id) ON DELETE CASCADE,
  response_json TEXT,           -- null when it was skipped
  outcome TEXT NOT NULL,        -- right, partial, wrong or skipped
  earned REAL NOT NULL,         -- 0 to 1
  paired INTEGER NOT NULL DEFAULT 0,
  answered_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS practice_answers_output ON practice_answers (output_id, answered_at);
-- Each time the person went on without waiting for the next day.
CREATE TABLE IF NOT EXISTS practice_skips (
  id TEXT PRIMARY KEY,
  output_id TEXT NOT NULL REFERENCES outputs(id) ON DELETE CASCADE,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS practice_skips_output ON practice_skips (output_id, at);
