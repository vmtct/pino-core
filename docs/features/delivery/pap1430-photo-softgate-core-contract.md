# PAP-1430 / Epic PAP-868 / orchestrator PAP-1375 — Staff Photo Soft Gate (Core)

Status: DRAFT CONTRACT; NOT STAGING READY. Migration Jira PAP-1435 is **TBD** in PAP-1387. No ordinal or executable migration file has been allocated. Previous hard-gate PR #1795 / migration 0138 closed unmerged; must never be reused.

## Canonical clock vs optional evidence
- PAP-10 check-in persists independently with server time, ShiftAssignment and replay guard. Camera denied/offline/TV unreachable never makes Timekeeping rollback.
- Post-clock Staff TOS POST `timekeeping/photo/upload`: `sessionId, clientUploadKey, mimeType, bytes:ArrayBuffer` through authenticated service binding. The server, not the client, derives Staff/Center from the persisted TimekeepingSession. No client-supplied Center or assignment is trusted.
- Response only on confirmed private R2 object and atomic D1 metadata/audit: `{data:{sessionId,photoId,status:"BOUND"}}`. A failed, missing or expired photo is not success. `GET timekeeping/photo/status?sessionId=` is self-scoped, absent photo => `MISSING_EVIDENCE`, bound => `BOUND`, tombstone => `DELETED`.
- The original Session remains immutable, photo is a separate optional evidence receipt. Unique Session, unique Staff + upload key, SHA-256 match and R2 head guard ensure no duplicate receipt on lost ACK. Replay with changed image/session fails.
- Upload restriction: 128..350KiB, JPEG / WebP signatures, private R2 `STAFF_DOCUMENTS`; no public URL, no original file persist in D1, no salary dependency.
- Do not activate retention Cron without PAP-872 review.

## Required D1 schema contract, awaiting PAP-1435 ordinal
* `workforce_checkin_photo_evidence`: id PK, timekeeping_session_id FK UNIQUE, staff_member_id FK, center_id FK, client_upload_key, object_key UNIQUE, mime_type, byte_size, sha256, bound_at, delete_after nullable, deleted_at nullable, status BOUND / DELETE_PENDING / DELETED. UNIQUE(staff_member_id,client_upload_key). Integrity constraints enforce matching session Staff/Center and single receipt; indexes for Center/Staff/period and retention.
* Apply `delete_after = finalized_at + 15 days` per matching `payroll_staff_settlements` at FINALIZED, including photos uploaded shortly after FINALIZED. Expired FINALIZED+15d periods cannot accept new images. PAID unrelated.
* Missing-evidence reasons and audit: Timekeeping check-in event begins with `MISSING_EVIDENCE` / `CAPTURE_PENDING`. Implemented Core service draft `POST timekeeping/photo/missing` supports `CAMERA_DENIED`, `CAMERA_UNAVAILABLE`, `CAPTURE_CANCELLED`, `UPLOAD_FAILED`, each with a client event idempotency key and canonical Staff/Session binding. Proposed missing-event table has id PK, session_id FK, staff_member_id, center_id, client_event_key, reason, recorded_at and UNIQUE(staff_member_id,client_event_key); each mutation is accompanied by a protected audit append. `GET timekeeping/photo/status` returns `missingReason` for missing evidence. Team PAP-1431 caller integration is pending; BO PAP-1432 must show absence/reason, not automatically block salary.
* R2 purge is separately owned by PAP-872; delete retries tombstone after confirmed R2 absence. Protect BO photo read with BO Manager/Founder Center+Payroll ACL.

## Integration gates
- TOS Draft [#1163](https://github.com/vmtct/pino-team-os/pull/1163) is Core dependent and has CI failure from unrelated existing TDD admission PAP-1452. Do not merge either PR from this note.
- PAP-1433 Pinoria Self is **separate**: check-in must not fail because TV is offline. Unresolved learner-person identity must preserve existing fail-closed integrity until correct reconciliation.
- Full PAP-1387 ordinal preflight needs every reservation including 0166 (Bill), all open/draft Core migration PRs, current main manifest and Staging D1 read-only predecessor. At this stage **TBD** is correct. Do not create numbered migration source without this proof.
- Authenticated Staging E2E PAP-1382 must test Center ACL, no photo/denied camera, R2 failure, lost ACK, same Session retry, retention, BO review, TV offline; Production manual only.
