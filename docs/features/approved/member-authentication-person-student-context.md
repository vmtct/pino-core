---
title: Person-linked Piner Member Student Context
feature_id: member-authentication
document_type: SPEC_ADDENDUM
spec_status: APPROVED
canonical_repo: pino-core
parent_spec: docs/features/approved/member-authentication.md
related_adrs: docs/adr/0019-pino-member-authentication-boundary.md, docs/adr/0031-parent-authentication-and-session-foundation.md, docs/adr/0035-parent-pin-authentication.md
---

# Person-linked Piner Member Student Context

PAP-2211 · Person-linked Piner User M3 adds a Person-root Student context to the existing authenticated Parent member boundary. It does not create a second authentication principal.

## Student selector contract

For an active Parent principal, Core returns the deduplicated union of:

1. Active Student actors whose canonical Person link resolves to the same Person as the Parent.
2. Active Student actors reachable through that Parent's active Guardian relationships whose half-open effective interval contains the current request time.

Resolve the Parent and Student Person IDs only from canonical Core links through parent_user_identity_view and student_profile_identity_view. A missing Parent Person link contributes no Person-root Student. Match by canonical Person ID only; never infer identity from mobile/phone, name, DOB, email, or any client-supplied Student or Person ID. Do not join Staff links into member authorization.

## Protected request authorization

GET /v1/member/students returns the selector union. The shared ParentStudentAccessService must use that same union for requireParentCanAccessStudent, so every protected request revalidates the current Parent status, Student status, Person link, or active effective Guardian relationship. A stale selector entry is denied when its link, status, or Guardian interval no longer authorizes it.

The private Afterschool member Student projection uses the same candidate union and keeps its existing active Center, affiliation, subscription, enrollment, and class filters. A Person link alone does not invent a Center membership or class enrollment.

## Authentication and privacy limits

Keep the existing Parent PIN credential, Parent principal, parent_user_id session lineage, session lifetime and revocation behavior, cookie/token handling, and request-time authorization. Person creation or Person links do not issue credentials, establish a new session, or enable independent Student or Guest login. A Student/Guest login requires its separately verified binding and credential-activation contract.

Do not accept a selected Student ID as proof of authorization. Existing switcher selection may choose among server-returned Student IDs, but Core must authorize each protected request independently.