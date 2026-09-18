---
title: Delivery Calendar Occurrence and Capacity Runtime Handoff v2 — House Shared Syllabus Binding
document_type: IMPLEMENTATION_HANDOFF
feature_id: delivery-occurrence-capacity
spec_status: APPROVED
implementation_status: IMPLEMENTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Bounded F2 continuation subordinate to the approved Delivery Calendar Occurrence and Capacity spec and PINO House syllabus-content technical readiness plan
parent_spec: docs/features/approved/delivery-occurrence-capacity.md
supersedes: docs/features/approved/delivery-occurrence-capacity-runtime-handoff-v1.md
---

# Delivery Calendar Occurrence and Capacity Runtime Handoff v2 — House Shared Syllabus Binding

## Purpose

Authorize `PLT-DELIVERY/F2-HOUSE-SYLLABUS-BINDING`, the bounded prerequisite that stores one exact published shared `PLT-SYLLABUS` version on an ordinary `HOUSE_PATH` Session before curriculum-consuming TOS projections are allowed to rely on it.

The objective is historical delivery truth, not curriculum authoring: Delivery records **which exact published shared SyllabusVersion this dated Session uses**. It never chooses a profile payload, never infers the latest published version at read time, and never becomes a Syllabus or pedagogy owner.

## Scope

In `pino-core`, F2 may:

- add nullable `sessions.learning_syllabus_version_id` referencing canonical `learning_syllabus_versions.id`;
- expose `learningSyllabusVersionId` on the canonical `Session` domain/read contract;
- add one owner-side command to bind or intentionally replace the exact shared version while the Session is still safely mutable;
- validate that the referenced shared version is `PUBLISHED`, its parent Syllabus is `ACTIVE`, and its owner is compatible with the Session Path;
- accept either direct `HOUSE_PATH` ownership by the same `path_program_id` or a `HOUSE_CURRICULUM` owner reached through the canonical `learning_curriculum_path_mappings` row for that Session Path;
- reject `TOPPI_PROGRAM`, a different House Path, a different neutral curriculum owner, DRAFT versions, archived parents, missing/ambiguous mappings, and late mutation;
- keep legacy `primary_syllabus_id` intact as compatibility state during bounded consumer migration;
- add bounded BO transport, audit, idempotency/concurrency protection, migration safety, and focused tests.

## Non-goals

F2 does not:

- implement `OPEN_STUDIO_DISCOVERY` Session context or relax `sessions.path_program_id NOT NULL`;
- copy legacy `primary_syllabus_id` into the shared binding or infer a shared version from legacy rows;
- auto-select `latest published` from `PLT-SYLLABUS`;
- author, validate, or persist ArtChitect, PianoHouse, or Little Piner profile payloads;
- implement TOS published-content projection, worksheet preview/print, or Practice Page resolution;
- implement local-authoring authentication, CORS/CSRF, or a Media ingestion/library workflow;
- change Attendance, Booking, Registration, Diary, Running Class, commercial, Journey, or learner-progress semantics;
- deploy, backfill production data, or mutate production/shared D1.

The separately approved ADR 0039 `OPEN_STUDIO_DISCOVERY` union remains later/parallel Delivery authority. This F2 deliberately adds the shared-version column in a shape that discovery may reuse later, but does not implement discovery behavior by implication.

## Dependencies and prerequisites

- `PLT-SYLLABUS` is canonical `IMPLEMENTED / LOCAL_INTEGRATED` and provides immutable published `LearningSyllabusVersion` identity plus `HOUSE_PATH` / `HOUSE_CURRICULUM` owner resolution.
- `PLT-SYLLABUS/F1-PROFILES` has locally integrated the neutral `HOUSE_CURRICULUM / little-piner` owner and explicit mappings from `little-piner-art` and `little-piner-piano`.
- Existing `PLT-DELIVERY` v1 Session lifecycle/materialization/capacity behavior remains the predecessor and must stay green.
- `PLT-ACCESS` supplies BO surface entitlement and existing `delivery.schedule.manage` authorization in canonical Session Center/Path context.
- `PLT-PARTICIPATION` remains owner of SessionParticipation/Attendance. F2 may read participation existence only as a mutation-freeze fact; it does not write Participation state.
- The PINO House syllabus-content technical readiness plan remains authority for why exact House Session binding is required before Art/Piano/Little Piner TOS projection.

## Module and ownership boundary

Delivery owns:

- `Session.learningSyllabusVersionId` as dated curriculum binding;
- the binding command, mutation timing, persistence guard, audit, and replay/concurrency behavior;
- compatibility validation against the canonical Syllabus owner context.

`PLT-SYLLABUS` owns Syllabus/SyllabusVersion identity, owner identity/mapping, publication state, and profile attachment/publication. Delivery may resolve those contracts but never edits their tables.

The child syllabus features own profile payload meaning. TOS remains a later read-only consumer. Child/TOS code must never update `sessions.learning_syllabus_version_id` directly.

Implementation stays inside `src/modules/delivery`, its existing BO delivery transport, additive migration/test surfaces, and narrow read-only `PLT-SYLLABUS` resolution through its owner contract. Do not import child-domain profile payloads into Delivery.

## Persistence and migration

Current-main re-entry uses `0081_delivery_house_shared_syllabus_binding.sql`, the next available migration after canonical production migration `0080_pinoria_companion_readiness_preprod_hardening.sql`. Historical 0079/0080 branch-order assumptions are superseded; migration ordering is re-attested from current main.

The migration may add:

```text
sessions.learning_syllabus_version_id TEXT NULL
  REFERENCES learning_syllabus_versions(id) ON DELETE RESTRICT
```

Existing rows remain byte-for-byte semantically unchanged with `NULL` shared binding. No legacy `primary_syllabus_id` row is auto-converted.

Database-authoritative guards must reject a non-null binding unless:

1. the exact referenced `learning_syllabus_versions` row exists and is `PUBLISHED`;
2. its parent `learning_syllabi` row is `ACTIVE`;
3. the parent owner is either:
   - `HOUSE_PATH` with `owner_id = sessions.path_program_id`; or
   - `HOUSE_CURRICULUM` with exactly the canonical mapping from `sessions.path_program_id` to that curriculum owner;
4. the owner is not `TOPPI_PROGRAM`.

Update guards must also prevent changing the exact binding after the Session is no longer `SCHEDULED` or after canonical SessionParticipation already exists for that Session. A first binding or correction therefore occurs before learner participation becomes historical delivery evidence.

If SQLite/D1 requires a table rebuild instead of a safe additive column, the implementation must preserve every Session ID, foreign key, status, capacity snapshot, legacy Syllabus value, time field, version, and audit-relevant column exactly, and `foreign_key_check` must be zero.

## Access and trust boundary

The binding mutation is private BO authority only.

- require BO surface entitlement;
- require existing `delivery.schedule.manage` in the canonical Session resource context (`centerId`, `pathId`, and `runningClassId` when present);
- derive Session Path/Center from persisted Session state, never client claims;
- derive shared Syllabus owner compatibility server-side from canonical `PLT-SYLLABUS` state;
- do not accept client-selected owner type, curriculum mapping, profile kind, role label, email allowlist, or UI placement as authority;
- do not expose a public/member binding mutation.

A later TOS content read uses its own approved staff permissions and does not inherit mutation authority from this command.

## Lifecycle and time

Shared Syllabus publication time and Session occurrence time remain distinct.

- A binding always points to an already `PUBLISHED` exact shared SyllabusVersion.
- Publishing a newer SyllabusVersion does not rewrite any Session binding.
- A Session may be bound or corrected only while `SCHEDULED` and before any SessionParticipation exists.
- Once participation exists or the Session leaves `SCHEDULED`, the exact binding is historical and immutable.
- Cancellation does not erase the binding.
- Recovery/replacement Sessions do not silently inherit the source Session binding; the caller must bind the replacement explicitly unless a later approved recovery rule says otherwise.

No `latest published` lookup is allowed in TOS or other consumers as a substitute for the stored exact ID.

## Mutation safety and concurrency

The binding command must be optimistic and replay-safe.

Input includes:

- exact `sessionId`;
- exact `learningSyllabusVersionId`;
- `expectedSessionVersion`;
- actor from canonical AccessPrincipal;
- idempotency/replay evidence using the repository command-receipt standard;
- required correction reason when replacing a different existing shared binding.

One finite atomic commit must:

- prove the Session remains `SCHEDULED` at the expected version;
- prove no SessionParticipation exists;
- prove the exact shared version is still valid and owner-compatible;
- update the exact binding and increment Session version;
- append audit;
- append replay receipt.

Same idempotency key + same request returns the same result. Reused key + changed request conflicts. Concurrent different bindings yield one winner and one stale/conflict loser. No loser may append audit or receipt for an uncommitted binding.

## Audit and provenance

Audit action should be equivalent to `delivery.session_shared_syllabus_bound` and record only bounded identifiers/provenance:

- Session ID;
- Center / Path / Running Class identifiers already present in Delivery context;
- previous shared SyllabusVersion ID or null;
- resulting exact shared SyllabusVersion ID;
- resolved Syllabus owner type and owner ID;
- actor User ID;
- correction reason when replacing an existing binding;
- request/correlation/time metadata.

Do not copy profile payload, rich text, worksheet metadata, Practice media, auth tokens, or private content into Delivery audit.

## Policy and configuration implications

The binding rule is an invariant/operational decision, not a new Policy Center stream.

- exact owner compatibility and immutable historical binding are product/domain invariants;
- the operator chooses the exact already-published curriculum version before participation;
- no configurable “latest”, automatic rollover, fallback priority, or hidden default is introduced;
- no new environment variable, R2 binding, Cloudflare Access application, or production configuration is required by F2.

## Errors and operational failure

Stable failures must distinguish at least:

- Session not found;
- shared SyllabusVersion not found;
- shared SyllabusVersion not PUBLISHED / parent unavailable;
- shared Syllabus owner incompatible with Session Path;
- mapped curriculum owner unavailable/ambiguous;
- Session no longer mutable for curriculum binding;
- Session already has participation / historical binding frozen;
- stale Session revision;
- idempotency conflict;
- authorization denied;
- dependency unavailable.

Failures are fail-closed and produce zero partial mutation. Private diagnostics may carry correlation context without exposing unpublished Syllabus/profile content.

## Required tests

Migration and persistence:

1. existing HOUSE sessions upgrade with `learning_syllabus_version_id = NULL` and all legacy fields/foreign keys preserved;
2. fresh greenfield applies through migration 0066 with `foreign_key_check = 0`;
3. valid same-Path published shared version binds;
4. valid `HOUSE_CURRICULUM / little-piner` version binds to both mapped Little Piner Paths;
5. wrong House Path, unmapped curriculum, `TOPPI_PROGRAM`, DRAFT version, archived parent, and unknown ID fail closed;
6. legacy `primary_syllabus_id` is preserved and never used to synthesize the shared exact ID.

Command behavior:

7. BO + `delivery.schedule.manage` required;
8. same request replay returns same binding;
9. changed payload with same idempotency identity conflicts;
10. stale expected Session version fails;
11. two concurrent different bindings produce one committed winner;
12. replacing a binding requires a reason and remains allowed only before participation;
13. binding/rebinding after SessionParticipation or after leaving `SCHEDULED` fails with zero writes;
14. audit + receipt exist only for committed binding.

Regression:

15. existing standalone/recurring materialization, primary Syllabus, capacity, cancellation/interruption/recovery, Open Studio, Participation, TOS day-session, and greenfield migration tests remain green;
16. no child profile payload or TOS projection behavior is introduced by F2.

## Validation commands

Run at minimum:

```text
npm run lint
npm run typecheck
npm run verify:feature-contracts
npm run verify:migrations:portable
npm run verify:greenfield-rebase
npm exec vitest run test/delivery-calendar-occurrence-session.test.ts test/session-primary-syllabus-schedule.test.ts <new-F2-focused-tests>
npm run verify
git diff --check
```

Before merge, exact-head CI must be successful and the exact candidate must satisfy the one review mode selected by the current Production Playbook, with no unresolved blocking defects.

## Rollout and rollback safety

F2 is additive and local-first. It does not deploy or backfill production.

Rollback before any shared environment contains F2 data may revert the code/migration candidate. Once an environment contains non-null shared Session bindings, rollback must preserve those exact IDs/history; do not drop the column or reinterpret it as legacy `primary_syllabus_id`.

Future `OPEN_STUDIO_DISCOVERY` implementation must reconcile with this column rather than create a second shared-version field. It may widen Session context/path nullability only under its separately approved invariant.

## Implementation stop conditions

Stop and return for governance review if implementation would require any of the following:

- selecting “latest published” at consumer read time;
- changing Syllabus/profile publication semantics;
- inventing a new Little Piner Path or bypassing `learning_curriculum_path_mappings`;
- direct child/TOS writes to Session binding;
- converting legacy primary Syllabus rows automatically;
- making Path nullable or implementing discovery context as an incidental side effect;
- changing Participation/Attendance semantics to make binding work;
- adding a new permission when `delivery.schedule.manage` cannot safely express the operator action;
- destructive migration/backfill or production mutation;
- unresolved P0/P1 security, correctness, migration, or approved-spec drift.

## Engineering checkpoint

Implementation is complete at **DEV_HANDOFF_READY** after current-main re-entry. This statement records engineering readiness only: it does not claim review PASS, merge, staging, deployment, or production authority. The exact candidate must still satisfy repository verification, exact-head CI, the selected review mode, and the canonical Merge Gate.

The implementation preserves `primary_syllabus_id`, persists only caller-selected exact shared version IDs, exposes `UNBOUND | READY | FROZEN`, and keeps TOS projection outside this packet.

## Independent audit

The reviewer selected under the current Production Playbook must inspect the exact candidate/current-main context and specifically verify:

- the shared exact ID is persisted on Session and never inferred from latest publication;
- DB/application owner compatibility covers direct House Path and neutral mapped House curriculum exactly;
- `TOPPI_PROGRAM` cannot bind an ordinary House Session;
- binding freezes before historical participation and cannot be rewritten after delivery evidence exists;
- legacy `primary_syllabus_id` remains compatibility state and is neither erased nor silently converted;
- no child pedagogy, TOS projection, local-authoring auth, Media ingestion, discovery context, or production authority leaks into Delivery F2;
- concurrency/idempotency/audit behavior cannot record a losing mutation;
- migration preserves every existing Session relation;
- all required focused/full validation is green.

## Definition of Done / handoff readiness

`PLT-DELIVERY/F2-HOUSE-SYLLABUS-BINDING` is locally complete when:

- migration and exact Session binding contract are implemented;
- valid direct/mapped House owner compatibility is proven;
- invalid/unpublished/cross-owner bindings fail closed;
- historical mutation freeze, idempotency, concurrency, and audit tests pass;
- the canonical Session read contract exposes the exact ID;
- existing Delivery/Participation/Open Studio/TOS regressions remain green;
- full repository verification passes;
- exact-head CI succeeds;
- the selected review mode reports no unresolved blocking findings;
- no staging/production is claimed.

Completion of this F2 closes only the PINO House syllabus-content readiness blocker for **Delivery exact-version binding**. Art/Piano/Little Piner child handoffs remain separately gated by their own payload/adapters, Media trust seam, local-authoring transport, and TOS projection contracts.
