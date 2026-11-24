# ADR 0043: Parent first PIN issue defers phone verification

## Status

Accepted — Founder direction on 21/11/2026, recorded in PAP-2211 · Person-linked Piner User #46107 and PAP-1885 · Parent-linked Afterschool User & PIN contract #46109.

## Context

PAP-2211 · Person-linked Piner User uses the existing Parent PIN credential as its compatibility account. BO first-time activation issues a temporary PIN to an existing Parent; the flow has no phone-verification step. The previous gate required `parent_contact_identifiers.verified_at`, which records phone possession verification and is set by a separate challenge flow. This prevented initial account activation even when the Parent and canonical Person phone were linked correctly.

The Founder selected Option 2: defer phone verification to a later phase and remove this condition from first-time issuance. This decision is limited to account/PIN activation. It does not authorize resetting Lam or any account with an existing credential.

## Decision

Authorized first-time Parent PIN issuance does not require `verified_at` in the current phase. The issuance path must not set or fabricate `verified_at`.

The current identity and mutation protections remain:

- Parent is active, and the caller has the existing Founder/Center authorization for the selected active Center.
- The Parent has exactly one primary, non-retired PHONE, uniquely owned by that Parent among active phone contacts.
- On the Person-linked path, an explicit active Parent↔Person link exists, and canonical `Person.mobile` equals the normalized primary Parent phone.
- There is no existing Parent PIN credential row, including REVOKED rows.
- The credential insert, Center/contact rechecks, idempotency/CAS behavior, audit, and one-time temporary-PIN handling remain atomic and unchanged.
- PIN reset and recovery continue to require a verified primary phone and keep their existing session-revocation behavior.
- Independent Student/Guest login remains unavailable until its own current-binding verification contract is implemented.

## Rationale

First-time account activation is staff-managed and already requires current Parent identity, explicit Person binding, a unique primary phone, selected-Center membership, and a privileged server-side action. Removing only the possession-verification predicate makes this phase usable while preserving those checks. Keeping `verified_at` truthful lets a later verification phase distinguish an unverified contact without reconciling or backfilling past issuance.

## Alternatives considered

- Keep the verification gate until the full phone-challenge flow is integrated: rejected because it blocks the current BO first-activation flow.
- Mark the contact verified during staff PIN issuance: rejected because staff issuance is not evidence of phone possession and must not fabricate verification.
- Remove verification requirements from reset, recovery, or independent Student/Guest login too: rejected as outside this decision.

## Consequences

A Parent may receive a first temporary PIN while the primary phone remains unverified. The system must keep that verification status visible and unchanged. A later verification implementation must bind evidence to the exact current phone value and invalidate it when that value changes.

The existing Parent PIN login and session model in ADR 0035 remains in force. This decision does not change session lifetime, PIN expiry/change behavior, credential hashing, login errors, Guardian authorization, or Production release policy.

## Invariants

- First PIN issuance never writes `verified_at`.
- Reset and recovery retain their verified-contact gate.
- An unverified, missing, retired, non-primary, duplicate, or mismatched phone cannot bypass the remaining identity and Center checks.
- Existing credentials are never silently reissued by the first-issue path.
- Student/Guest independent login continues to require current phone-binding verification.

## Migration / rollout

No schema migration or staging-data repair is required. Apply the policy to the guarded first-issue Core command and update BO copy/errors to describe the primary-phone and Person-link requirements without claiming verification is required. Keep verification implementation as a separately scoped later phase. Do not modify existing `verified_at` values.

## Supersedes / superseded by

This ADR supersedes the verified-primary-phone precondition from PAP-1884 · Person-principal Piner accounts #45743 **only for first-time Parent PIN issuance**, as explicitly recorded by Founder in PAP-2211 · Person-linked Piner User #46107. It supplements ADR 0035 · Parent authentication uses a staff-bootstrapped PIN; all other ADR 0035 decisions remain unchanged.
