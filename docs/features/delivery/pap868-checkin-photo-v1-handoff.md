# PAP-868 — Check-in Photo Evidence V1: Core-to-Team handoff

**Scope:** PAP-869 Core evidence, PAP-872 deletion engine; dependent PAP-870 TOS and PAP-871 BO Team UI. Founder-approved UI in PAP-846. This file is a source implementation receipt, **not** merge/release or D1 deployment authority.

## Core contracts

- TOS `POST /timekeeping/photo/upload`: authenticated Team→Core service-binding command. Body `{centerId,assignmentId,mimeType:"image/jpeg"|"image/webp",bytes:ArrayBuffer,clientUploadKey}`; response `{data:{photoId,capturedAt,expiresAt}}`.
- TOS `POST /timekeeping/check-in`: existing body adds optional `photoId`. When environment `CHECKIN_PHOTO_MODE="REQUIRED"`, an absent photo fails; otherwise old records remain supported. Backend independently verifies R2 HEAD/size/content-type/sha and staff/center/assignment ownership. Replay idempotency is checked **before** receipt verification, so a successful check-in remains replayable after the one-time image receipt is BOUND.
- BO scoped `GET /workforce/payroll/periods/:periodId/staff/:staffId/checkin-photos?centerId=<uuid>&offset=0`: 100 sessions/page, photo metadata but no binary; includes sessions with no image and DELETED tombstones.
- BO private `GET /workforce/timekeeping/photos/:photoId?centerId=<uuid>`: Core returns private binary, Team route emits `Cache-Control: private, no-store`; no CDN/public asset URL.
- R2 uses the existing private `STAFF_DOCUMENTS` binding under the distinct `timekeeping-checkin/<center>/<staff>/<photo-id>.jpg` namespace. Stored object/metadata subject to scoped BO authorization.
- Migration `0138_workforce_checkin_photo_evidence.sql` (0137 was claimed by merged PAP-659). Session `checkin_photo_id` insert-only; SQLite triggers bind STAGED receipt atomically and mark `delete_after` on staff FINALIZED; legacy sessions intentionally null.

## Retention and rollout

- Per-staff `payroll_staff_settlements.finalized_at + 15 days` is the ONLY bound-photo deadline. `PAID` does not alter it. For STAGED photos not linked to a successful session, expiration is 24h. For never-finalized employees, bound images remain and require policy review.
- Core `scheduled` handler calls `purgeDue()` ONLY when `CHECKIN_PHOTO_CLEANUP_MODE="ENABLED"`. No cron configured by this source slice; the production release operator must separately schedule, enable and verify it. Do NOT promise 15-day physical removal before scheduler authority and receipt.
- Deletion marks DELETE_PENDING, physically deletes R2, HEAD verifies absence, then writes DELETED tombstone and audit. Errors leave pending for retry; no image bytes in D1 or immutable payroll snapshot.
- **Open product/security acceptance blockers:** legitimate camera failure has no separately approved/audited no-photo override; Team currently shows error and prevents ordinary check-in. Synchronous Core R2 upload handling through service binding needs CI/integration verification under real production size/transport limits. Retention cron/backlog alert not deployed. No explicit server-origin proof can guarantee camera frames were not synthetically substituted.
- Rollout order: governed migration 0138 → Core version deployed with both flags disabled → Team deployed → operator validates storage ACL and camera-on-HTTPS → explicitly enable `CHECKIN_PHOTO_MODE=REQUIRED` by approved release. Enable cron/cleanup only after separate governed R2 delete canary and verification. Never activate required mode before Team is serving compatible UI.

## Tests
- `node:sqlite` offline migration smoke: STAGED→BOUND, rejected reuse/expired receipt, legacy null row, settlement+15 days, post-settlement binding deadline. Script is preserved on i5 `D:\pino-worktrees\pap869-migration-smoke.cjs`.
- `test/workforce-timekeeping.test.ts` (21 cases), includes new photo binding & required policy; use `npm run verify` and exact-head GitHub CI before FC1 merge.
- Code ownership: independent isolated DEV worktree/branch; FC1 sole merger per PAP-512 after explicit PR-ready handoff and live admission. No staging, Production, D1 write or payroll payment permitted here.
