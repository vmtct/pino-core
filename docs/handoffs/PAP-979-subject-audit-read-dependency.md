# PAP-979: subject audit read dependency

Status: PROPOSED CONTRACT / NOT IMPLEMENTED. Parent PAP-879; presentation authority PAP-979.
Feature-Code: PLT-BO; Feature-Id: bo-operational-read-plane; Project-Code: PRJ-PLT.
This dependency packet does not amend governance, permission policy, registry readiness or PAP-512 order.

## Evidence

Inspected Core main 2c782c20 and Team PR #845 at 347483651a162b26b892d3ed2b73648910250132 on Windows i5.
src/transport/bo/access-admin-control-plane.ts GET access/audit accepts limit/offset/query/outcome and delegates to AccessService.listAuditPage.
src/modules/access-control/infrastructure/d1/access-repository.ts listAccessAuditPage reads Access-admin audit with its own action predicates.
It has no exact Student/Running Class subject-type and subject-ID read contract or domain resource authorization.
The Student Visit read service concerns student_visit events; it cannot stand in for Student profile history.
Do not reuse the global Access table API or invent client-side cross-entity filtering.
No source read endpoint meeting PAP-979 was found. Serving staging is a separate verification.

## Bounded owner implementation required

Implement a private, BO-only subject audit read, independently reviewed before wiring Team.
The owner must confirm the canonical persisted subject vocabulary for Student profiles and Running Classes from their actual event producers; UI labels student/running_class are not proof of stored taxonomy.
Resolve authenticated canonical actor and BO entitlement. Load the actual subject, derive canonical scope/tenancy from that subject, and invoke existing domain authorization. Neither URL scope nor job title grants access.
Decide and document audit visibility/redaction under canonical Access/domain authority; ordinary profile view must not silently grant raw audit payload visibility.
No new permission or scope is proposed by this packet.

Database query must constrain subject_type AND subject_id AND the authorized canonical resource/tenant scope before pagination/search. Order occurred_at DESC,id DESC with a stable opaque keyset cursor tied to subject and query. Reject mismatched cursor, unknown subject type, invalid ID, invalid limits and unauthorized resources. Bound limit to 50 and search to 120 characters. Do not leak existence or total counts across scope.
Project only approved redacted properties; never return arbitrary payload_json, credentials, request headers or PII by default. Search only the same permitted redacted action/actor/field projection.
Return events plus nextCursor (null at end). Event display projection: id, subject_type, subject_id, occurred_at, actor_id/display label, action, approved field/before/after/description, outcome. The final transport route and persisted type mapping remain owner-confirmed, not declared available here.
No schema/migration, command, outbound dispatch or data backfill is required/authorized by this proposal.

## Team readiness and negative tests

Team bo-history.js already accepts an injected domain-owned reader of {subject_type,subject_id,query,cursor,limit} -> {events,nextCursor}. Runtime passes no reader until this dependency ships; History displays unavailable and performs zero global audit calls.
It rejects an entire mismatched entity/type response, invalid order, duplicate records/cursor and stale responses after subject/search change. These are defense-in-depth checks, never server ACL.
Required Core tests: Manager/Staff allow/deny according to approved policy, 403/no cross-scope data, same ID/different type, different ID/same type, nonexistent/invalid subject, cursor tampering across query/subject, newest-first equal-time tie-breaks, pagination with intervening writes, redaction/search preventing sensitive disclosure. Test with injected/local isolated DB only.
After owner PR is reviewed, wire exactly that admitted endpoint in a separate source change; run authenticated staging ACL/readback and negative leakage tests under FC1's release admission. Until then record LIVE_VERIFICATION_PENDING and CORE_AUDIT_READ_DEPENDENCY, never full functional DONE.

## Delivery boundary

Documentation-only PR. No runtime endpoint is implemented or exposed. No D1 mutation, staging/Production deploy, merge, sender test, governance change or 29-module adoption. FC1 owns downstream review, merge and staging acceptance.
