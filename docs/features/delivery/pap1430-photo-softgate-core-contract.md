# PAP-1430 / PAP-1435 — Staff photo soft gate, current-main successor

Scope: PAP-868 Check-in Photo Evidence, PAP-1609 Staff Check-in Camera, PAP-938 TOS Runtime, PAP-2429 Ca Lam P0. Local candidate only; protected CI, Staging admission and authenticated acceptance remain separate.

## Supersedes the historical draft design
- Historical Core PR #1988 (ff8ad7cc) and Team PR #1163 (e9288da2) retain audit provenance; do not merge their obsolete trees or force-push their branches.
- Founder-approved Camera-first normal flow: capture before canonical clock request; an explicit unavailable/denied/cancelled fallback still uses the same authorized TimekeepingSession. Evidence is optional after the clock commits. No second clock writer or rollback of canonical attendance.
- Keep the existing Timekeeping check-in event unchanged. The self-scoped photo status projects MISSING_EVIDENCE/CAPTURE_PENDING when no evidence or explicit missing reason exists; subsequent missing events are audited separately. Do not claim an initial explicit missing event was persisted by check-in.
- Dedicated Team binary upload route uses existing authenticated TOS credential; Core derives Staff/Center from the owned session. No client-supplied ownership. Existing legacy check-in UI is not retired by this slice.
- MIG-0215 is the assigned candidate under PAP-1435 and PAP-1387. Predecessor 0214, current migration/epoch collision census and live Staging ledger must be rechecked at delivery. No manual Production apply.
- Private R2 JPEG/WebP 128..350 KiB, hash and idempotent binding, one receipt per canonical session; explicit missing reasons. Read status is self-scoped. Retention is finalized settlement +15 days, with orphan fencing; no scheduler activation or BO read capability implied by this change.
- Required acceptance: fresh exact-head protected CI, guarded main CD, exact serving provider and migration readback, authorized Staff/Center positive and negative tests, lost acknowledgement and same-session retry, no duplicate clock or payroll change, independently verify BO photo review and retention before claiming full epic acceptance. Team runtime admission remains default-off until provider and parent integration are verified.
