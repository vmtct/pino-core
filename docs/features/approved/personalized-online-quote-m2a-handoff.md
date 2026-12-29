---
title: Personalized Online Quote M2A Draft Handoff
document_type: IMPLEMENTATION_HANDOFF
feature_id: personalized-online-quote
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Founder 2026-12-29 M2A draft-only approval PAP-2733 under PAP-2624
---
# M2A quote draft handoff
## Purpose
Implement the approved M2A draft-only Core service, following the exact [technical baseline](../../PAP2733-quote-M2A-handoff-proposal.md).
## Scope
Create, list, read, update and recover drafts, four recipient cases. TOS native operator only. No other surface activation.
## Non-goals
No issuance, send, payment, revoke/archive, new identity, real IAP data transfer, deployed grants or Production.
## Dependencies and prerequisites
Core identity, workforce, access-control, canonical IAP policy. Exact policy adapter and D1 migration proof before activation.
## Module and ownership boundary
Acquisition owns drafts, identity/workforce/access retain authority. No alternate writer or duplicate pricing.
## Persistence and migration
UUIDv7 Core ID, immutable numeric legacy mapping, original public links and audits unchanged. Same-statement authorization and CAS. Synthetic-only until separate cutover admission.
## Access and trust boundary
Authenticated TOS staff, explicit Center grant, exact active leadership/open session. Manager and PA default grants only in admitted activation per PAP-1088. Revalidate each action.
## Lifecycle and time
Draft only, server ICT policy clock, existing expiry/retention and locked holds preserved.
## Mutation safety and concurrency
Exact create intent + canonical fingerprint, same actor and Center recovery, revision CAS, current duty/grant/recipient/record fence atomic. No client totals or prices.
## Audit and provenance
Immutable origin and append-only actor, session, responsibility and revision. Never log private recipient content or public capabilities.
## Policy and configuration implications
Pinned canonical IAP policy adapter; AC qualified only, other programs consultation-only until separately qualified. Fail unavailable if policy cannot be verified.
## Errors and operational failure
Typed invalid, forbidden, unavailable and conflict; no fake success or cross-Center existence leaks.
## Required tests
Two-Center fixture parity, cross-Center, checkout/revocation, stale revision, exact recovery, identity continuity, audit and rollback. Actual D1 and authenticated Staging evidence required.
## Validation commands
Focused PAP-2733/PAP-3153 tests, typecheck, feature registry, module boundaries, API registry when transport changes, git diff --check.
## Rollout and rollback safety
No deployed migration, public link change, dual writer or role activation in local increment. Synthetic Staging admission separate, Production held.
## Implementation stop conditions
Missing policy pin, exact grant, atomic D1 fence or migration evidence blocks activation; no bypass.
## Definition of Done
Actual draft API plus canonical storage, scoped ACL and authenticated persistence; M2B separate.
## Independent audit
N/A_BY_SOLO_FOUNDER. Normal repository checks required.
