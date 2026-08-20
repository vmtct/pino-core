PRAGMA foreign_keys = ON;

CREATE TABLE centers (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND lower(id) = id AND substr(id, 15, 1) = '7'),
  center_key TEXT NOT NULL UNIQUE CHECK (length(trim(center_key)) BETWEEN 1 AND 96),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) BETWEEN 1 AND 160),
  time_zone TEXT NOT NULL CHECK (length(trim(time_zone)) BETWEEN 1 AND 128),
  status TEXT NOT NULL CHECK (status IN ('active', 'inactive')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
