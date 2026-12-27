-- A handoff records the active leader's note. It never changes attendance.
CREATE TABLE workforce_shift_leader_handoffs (
 session_id TEXT PRIMARY KEY NOT NULL REFERENCES workforce_timekeeping_sessions(id),
 responsibility_id TEXT NOT NULL REFERENCES workforce_shift_leader_responsibilities(id),
 recorded_by TEXT NOT NULL REFERENCES access_users(id),
 note TEXT NOT NULL CHECK(length(trim(note)) BETWEEN 3 AND 500),
 recorded_at TEXT NOT NULL
);
