-- PAP-872: read-only retention eligibility, no deletion authority by itself.
-- Bind one canonical current UTC instant, and a bounded row limit.
WITH candidates AS (
 SELECT p.id,p.object_key,p.status,p.delete_after,p.bound_at,
        s.staff_member_id,s.center_id,s.work_date,
        MIN(f.id) AS settlement_id,
        MIN(f.finalized_at) AS finalized_at,
        COUNT(f.id) AS settlement_count
 FROM workforce_checkin_photo_evidence p
 JOIN workforce_timekeeping_sessions s
   ON s.id=p.timekeeping_session_id
  AND s.staff_member_id=p.staff_member_id AND s.center_id=p.center_id
 JOIN payroll_staff_settlements f
   ON f.staff_member_id=s.staff_member_id AND f.center_id=s.center_id
  AND s.work_date BETWEEN f.period_start_date AND f.period_end_date
  AND f.status='FINALIZED'
 WHERE p.status IN ('BOUND','DELETE_PENDING')
 GROUP BY p.id
), deadlines AS (
 SELECT *,strftime('%Y-%m-%dT%H:%M:%fZ',finalized_at,'+15 days') AS due_at
 FROM candidates WHERE settlement_count=1
)
SELECT id,object_key,status,settlement_id,finalized_at,due_at
FROM deadlines
WHERE due_at IS NOT NULL AND due_at>=bound_at
  AND (delete_after IS NULL OR delete_after=due_at)
  AND due_at<=?
ORDER BY due_at,id LIMIT ?;
