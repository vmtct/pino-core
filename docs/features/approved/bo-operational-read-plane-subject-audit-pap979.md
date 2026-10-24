---
title: PAP-979 bounded BO subject history
spec_status: APPROVED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Founder PAP-979 Completion assignment and PAP-512 Phase B, following FC1 CODEX_HANDOFF_READY receipt 16091
feature_id: bo-operational-read-plane
feature_code: PLT-BO
---

# PAP-979 subject audit read amendment

This reconciles the direct Founder DEV assignment into PLT-BO. It adds only the real private read contract required by PAP-979; #1836 was a dependency proposal, not a runtime implementation. PAP-184, PAP-512, PAP-507 and PAP-980 apply. No migration, permission-registry change, backfill, global audit endpoint, related-entity expansion, command, outbound, merge or deployment is authorized here.

F1: existing Core Identity/Delivery own Student/Running Class identities and persisted audit vocabulary. `student_profile` and `running_class` are confirmed from their actual producers. Student Visit, Subscription, and Running Class Responsibility events are different subjects. The private BO transport orchestrates owner services; the platform reader touches only audit_events.

F2: authenticate through the existing BO service binding, require current BO surface entitlement and canonical subject permission. Student metadata requires GLOBAL `student.profile.view` AND GLOBAL BO entitlement: Student profile events have no immutable Center ownership, and current enrollment cannot grant access to all historical profile events. Scoped Student requests return 403. Class metadata requires `delivery.schedule.view` and BO entitlement against its actual Center/Path/Class, with an explicit canonical GLOBAL/CENTER intersection. PATH/Class-only grants are not admitted for historical read; mixed grants cannot bypass the Center intersection. A non-global actor additionally needs verifiable historical `payload.centerId` equal to the authorized Class Center for EVERY matching event, including events beyond a page or search. Foreign or absent provenance returns 409, with no partial rows/count. Global domain readers can view redacted metadata across Centers in this one PINO tenant. Job titles and `access.audit.view` grant nothing here.

The permitted projection is event ID, exact subject identity, occurrence time, fixed action label, generic actor label, and normalized outcome. All actor IDs, names, emails, arbitrary descriptions, fields and before/after values are redacted for EVERY actor, including Founder. No raw payload is returned or searched. This is redacted domain history, never raw Audit administration. Richer identities/values and wider scoped Student visibility require an owning-domain visibility/provenance decision, not a UI fallback.

Tenant isolation is the canonical single-tenant D1 binding; this schema contains no tenant_id. Environment is additionally constrained in every query and cursor. Caller tenant/Center/resource overrides are rejected. Do not claim multi-tenant row-level isolation or real staging binding verification from these local tests.

F3: read-only existing immutable audit facts. Sort `occurred_at DESC,id DESC`. AES-GCM opaque keyset cursor expires after 15 minutes and binds exact type, ID, query, actor, authorized resource, global/scoped mode, entity version and environment. A changed entity invalidates pagination; restart from page one. Inserts before an existing page boundary do not shift later pages or duplicate records; this is keyset navigation, not a historical snapshot.

F4: no writes, migrations or new policy/identity. Reauthorize actor/surface/domain and check canonical entity version again before returning rows; concurrent changes fail closed. Cursor cryptography uses a domain-separated key derived from existing STAFF_PASSWORD_PEPPER (minimum 32 characters), with no new secret mutation. Missing configuration fails closed.

F5: reuse audit_events and existing subject index. No new audit writer or shadow ledger. Search only fixed disclosed action/actor/outcome labels. No total count, hidden-payload matches, generic audit listing or browser filtering substitute.

F6: INVARIANT — exact identity, deny by default, redaction, bounded limits. No configurable business policy. The existing DB/APP_ENV/STAFF_PASSWORD_PEPPER binding remains deployment configuration.

F7: private route `GET audit/subject` via BoAccessControlPlane, query object in request.body. Team facade is `GET /api/bo/audit/subject`. Input fields: required subject_type and lowercase UUIDv7 subject_id; optional query (<=120 characters), limit (integer 1..50, default 50), cursor (opaque string <=2048 or null). Unknown keys and caller resource overrides are 400. Response `{data:{events:[{id,subject_type,subject_id,occurred_at,actor_id:null,actor_label,action,outcome,field:null,before:null,after:null,description:null,redacted:true}],nextCursor:string|null}}`. Outcomes are succeeded/failed/denied; Team localizes them. Errors: 400 malformed/mismatched/expired cursor, 401 invalid authentication, 403 denied/unavailable subject, 409 unproved historical scope or concurrent subject change, 500 missing cursor configuration/internal failure. Error bodies contain no raw exception details.

Verification: test/bo-subject-audit.test.ts exercises real local Workers D1 queries, authenticates and authorizes through the real BO transport, and covers positive explicit Manager/Staff grants, cross-Center/type/ID/environment negatives, spoofed tenant input, redaction/search leakage, stable ties/pagination, tampering and replay, concurrent version changes, 401/403/409/500. It does not prove shared staging, multi-tenant deployment, or browser-integrated Core behavior. FC1 owns source admission and staging; never mark PAP-979 functional Done from this evidence.

Known acceptance limitation: existing unscoped historical events cannot safely serve Center-only Staff history without a separately approved provenance/visibility resolution. No data backfill or migration is part of this implementation. Global authorized readers work; scoped Class reads work only where historical Center proof exists. Keep these denials explicit during staging acceptance.
