# PAP-3182 · Payroll extra-time source eligibility

Epic: PAP-1063 (Compensation & Payroll). Canonical feature decision: PAP-3182.

The existing TOS request and BO review APIs retain their contracts, ownership,
permissions, financial-write authority, idempotency, append-only history and audit.
New submissions and approvals must establish an active assignment for the exact
Staff × Center × work date and exactly one linked CLOSED attendance session.
Use the latest effective timekeeping correction rather than raw recorded timestamps.

The eligible interval is actual attendance before the first effective assignment
window or after its last effective window. FULL_SHIFT, CUSTOM_RANGE and
CLASSROOM_TIME use their canonical effective windows; gaps between teaching windows
are not extra time. Cancelled/missing/ambiguous source facts fail closed.
No rounding of attendance expands eligibility. An interval crossing an effective
assignment boundary is rejected, not clipped. BO approval must additionally remain
within the original request and retain ordinary paid-overlap and rate checks.

Source reads are compared in the same atomic D1 batch as the command and its
audit event, so source changes cannot silently authorize a stale command.
Exact idempotency replay and rejection of stale pending requests remain supported.
This is validation only: it does not alter any existing request, correction,
settlement, ACL, schema, or historical salary calculation. Existing immutable
review and settlement history is not retroactively reinterpreted.
