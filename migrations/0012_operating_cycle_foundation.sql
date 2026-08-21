-- Keep LF line endings: remote D1 migration parsing can reject CRLF trigger definitions.
PRAGMA foreign_keys = ON;

CREATE TABLE terms (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  center_id TEXT NOT NULL REFERENCES centers(id) ON DELETE RESTRICT,
  code TEXT NOT NULL CHECK (length(trim(code)) BETWEEN 1 AND 96),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 160),
  start_date TEXT NOT NULL CHECK (start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  end_date TEXT NOT NULL CHECK (end_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND end_date >= start_date),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(center_id, code)
);

CREATE INDEX idx_terms_center_dates ON terms(center_id, start_date, end_date);

CREATE TABLE term_weeks (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  term_id TEXT NOT NULL REFERENCES terms(id) ON DELETE RESTRICT,
  code TEXT NOT NULL CHECK (length(trim(code)) BETWEEN 1 AND 96),
  ordinal INTEGER NOT NULL CHECK (ordinal > 0),
  start_date TEXT NOT NULL CHECK (start_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  end_date TEXT NOT NULL CHECK (end_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND end_date >= start_date),
  rhythm_key TEXT NOT NULL CHECK (length(trim(rhythm_key)) BETWEEN 1 AND 96),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(term_id, ordinal),
  UNIQUE(term_id, code)
);

CREATE INDEX idx_term_weeks_term_dates ON term_weeks(term_id, start_date, end_date);

CREATE TRIGGER term_weeks_insert_within_term
BEFORE INSERT ON term_weeks
BEGIN
  SELECT RAISE(ABORT, 'TERM_WEEK_OUTSIDE_TERM')
  WHERE NOT EXISTS (
    SELECT 1 FROM terms
    WHERE id = NEW.term_id
      AND NEW.start_date >= start_date
      AND NEW.end_date <= end_date
  );
END;

CREATE TRIGGER term_weeks_insert_no_overlap
BEFORE INSERT ON term_weeks
BEGIN
  SELECT RAISE(ABORT, 'TERM_WEEK_OVERLAP')
  WHERE EXISTS (
    SELECT 1 FROM term_weeks
    WHERE term_id = NEW.term_id
      AND NOT (NEW.end_date < start_date OR NEW.start_date > end_date)
  );
END;

CREATE TRIGGER term_weeks_update_within_term
BEFORE UPDATE OF term_id, start_date, end_date ON term_weeks
BEGIN
  SELECT RAISE(ABORT, 'TERM_WEEK_OUTSIDE_TERM')
  WHERE NOT EXISTS (
    SELECT 1 FROM terms
    WHERE id = NEW.term_id
      AND NEW.start_date >= start_date
      AND NEW.end_date <= end_date
  );
END;

CREATE TRIGGER term_weeks_update_no_overlap
BEFORE UPDATE OF term_id, start_date, end_date ON term_weeks
BEGIN
  SELECT RAISE(ABORT, 'TERM_WEEK_OVERLAP')
  WHERE EXISTS (
    SELECT 1 FROM term_weeks
    WHERE term_id = NEW.term_id
      AND id <> OLD.id
      AND NOT (NEW.end_date < start_date OR NEW.start_date > end_date)
  );
END;
