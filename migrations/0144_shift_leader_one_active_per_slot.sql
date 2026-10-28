-- PAP-1112: enforce one ACTIVE Shift Leader per Center, shift template and local work date.
-- SQLite/D1 partial UNIQUE index is the atomic concurrency arbiter across distinct assignments.
-- CANCELLED history is retained; cancellation frees the slot for a replacement/handoff.
-- Staging preflight 2026-10-28 returned zero existing duplicate ACTIVE triples.
CREATE UNIQUE INDEX idx_workforce_shift_leader_one_active_center_template_day
ON workforce_shift_leader_responsibilities(center_id, shift_template_id, work_date)
WHERE status='ACTIVE';
