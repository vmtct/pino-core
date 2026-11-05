---
title: Bills Table Read Projection
document_type: FEATURE_SPEC
feature_id: bill-table-read-projection
feature_code: PLT-BILL-HO
feature_kind: EXPERIENCE_SLICE
spec_status: APPROVED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: PAP-1527 under PAP-1362; Founder Bill Table V2 and scoped implementation instruction 2026-11-05
surfaces: pino-core, pino-team-os
---

# Bills Table Read Projection

## Intent and ownership

PAP-1527 implements only the additive financial read slice of Epic PAP-1362.
Canonical financial rules remain with PLT-BILLING / recurring-learning-product-plan-billing.
This record reconciles the previously Jira-only PLT-BILL-HO code for this read slice;
it does not claim all Epic behaviors or FE acceptance are implemented.

Bill Table V2: BO exactly 10 business columns: Bill, payer, students, Subscription
lines, net, collected, balance, status, latest payment, creation. HO adds Center
after students (11 columns). Controls are separate. PINO DS and TDD are FE-owned.

## Contract and bounded scope

Authenticated BO and private Founder HO use additive
`GET billing/bill-table/center/:centerId?limit=50&after=<cursor>`.
Limit 1..100; unique query keys; descending (status, updated_at, Draft ID)
keyset cursor using existing idx_bill_drafts_center_status. Pass the returned
nextCursor through URLSearchParams; its validated format is status~UTC time~ID.
Existing read and write endpoints remain unchanged. Cursor is pagination only,
never authority. Each page reapplies live authorization and the SQL Center fence.
BO additionally rejects conflicting resource Center context.

Coverage is explicitly `CENTER_BOUND_DRAFT_ORIGIN_ONLY`: Draft and issued Bills
whose authoritative Center is stored in bill_drafts. Legacy Sale has no canonical
billing Center; exclude it rather than infer from Student/Path or duplicate it
across Centers. No schema or migration is authorized. Legacy inclusion requires
an independently approved Center ownership contract. Bill code has no schema
source: `billCode=null`, `billCodeState=UNAVAILABLE`; never display UUID as code/name.

Rows carry Draft/Bill/payer/linked Student IDs separately from display fields.
All payer and Student labels return `{state: REDACTED, label: null}`. No identity
table is read. Existing directory permissions require independent permission
intersection AND row visibility; billing.view is insufficient. No permission or
grant is added. Authorized identity enrichment is deferred until a bounded owning
identity contract proves each row+name in the requested Center.

Distinct Student count is complete; at most 100 distinct Student IDs with redacted
display states are returned per row, sorted and deduplicated, with explicit
`studentsTruncated`. Line count counts linked Subscription items, not students.
FE must show redaction honestly and must not enrich via per-row HTTP calls.

One SQL statement selects at most limit+1 Drafts, aggregates their items and
payments without row multiplication, and emits `hasMore/nextCursor`. Each page
is consistent; different pages are live reads, not a frozen multi-page snapshot.
Net = sum(quantity*unit price - line discount) - Bill discount. Collected =
CONFIRMED nonvoided PAYMENT minus REFUND. Balance = net - collected. Drafts use
their official editable snapshot (no receivable); invalid Draft totals return
UNAVAILABLE/null. Invalid issued totals, missing issued Bill, payer disagreement
or mixed non-Subscription items fail the page with 409, never partial success.

Latest payment = maximum normalized UTC occurrence of CONFIRMED nonvoided
PAYMENT only; refund does not update it; no eligible payment returns null.
Malformed confirmed PAYMENT timestamps fail closed. Creation is always the
original Draft timestamp, explicitly sourced BILL_DRAFT, and survives Issue.
Freshness carries Draft and Bill versions, ledger count/version sum and maximum
update time (not an optimistic write token or an immutable historical snapshot).

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity
COMPLETE. Billing owns all queried tables and financial derivations. IDs remain
canonical references; business code and identity display labels are unavailable.
No cross-module table lookup or new domain owner.

### F2. Access Control, Actor Context, and Trust Zone
COMPLETE. Native BO AccessControlPlane authenticates and requires BO entry plus
`billing.view` at explicit Center. HO remains live GLOBAL Founder-only and also
checks `billing.view` for that Center. Anonymous, suspended/revoked, missing
surface/permission and wrong-Center actors must be denied by existing kernel.
Identity display always redacted, including Founder; title/role never substitutes
for label authorization. No PII values in logs/audit. PAP-1057 governs.

### F3. Lifecycle and Time
COMPLETE. Draft/issued/void and derived collection states remain distinct.
Original creation, update freshness and payment occurrence are separate.

### F4. Mutation Safety, Idempotency, and Concurrency
COMPLETE. Read-only, one SQLite statement snapshot; no writer, migration or
idempotency change. Pagination can reflect intervening writes between pages.

### F5. Audit and Change Provenance
COMPLETE. Existing audit/writers unchanged. No synthetic audit events. Financial
versions come from canonical rows and include transaction voids/reversals.

### F6. Policy, Configuration, and Decision Ownership
COMPLETE. INVARIANT: existing ledger math, Center isolation and PII guards.
OPERATIONAL_DECISION: none. POLICY: none. DEPLOYMENT_CONFIG: none.

### F7. Errors, Observability, and Operational Failure
COMPLETE. 400 malformed pagination, existing authorization denials, 409 issued
inconsistency, explicit unavailable Draft/code and redacted identities. Database
errors propagate; no fallback, fake balance or dummy success.

## Validation and limits

Focused SQLite query/transport tests, existing billing regressions, typecheck,
feature-contract and module-boundary checks; full verify when feasible. No commit,
push, PR, merge, Staging, Production or ACL mutation is authorized in this session.
Code/legacy coverage/name enrichment limitations must be reported to consumers.
