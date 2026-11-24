---
title: Canonical Person Mobile
feature_id: member-authentication
document_type: SPEC_ADDENDUM
spec_status: APPROVED
canonical_repo: pino-core
parent_spec: docs/features/approved/member-authentication.md
---

# Canonical Person Mobile

PAP-2168 · PLT-PERSON — HO Person Directory & Identity Visibility and PAP-1832 · PNR-IDENTITY own the Person and authentication boundaries. PAP-2211 · Person-linked Piner User implements this addendum. PAP-2227 · MIG-TBD — canonical Person.mobile tracks schema admission.

## Field contract

| Surface | Value displayed | Who writes |
| --- | --- | --- |
| Parent creation and profile | Person.mobile | Authorized Parent create/edit flow |
| Student creation drawer and profile | Person.mobile | Authorized Student create/edit flow |
| Guest creation and profile | Person.mobile | Authorized Guest create/edit flow |
| User module | Person.mobile | Read-only |

Core persists the normalized mobile on Person. Create joins any supplied mobile to the Person and actor in the existing atomic create operation. Edit resolves Person through the server-side canonical actor link after checking the actor, action, and Center. A later read through any authorized linked actor returns the current Person value. Omitted mobile on an edit means no field update. Forms retain their own existing optional/required rules. Normalize with the existing Core phone parser and reject a number held by another Person. Resolve identity through stored links, including the direct Guest Person relation.

## Authorization and mutations

Each actor route applies its current surface entitlement and Center policy. Check explicit authorization for mobile changes instead of using an edit permission scoped to another field. A write identifies the authorized actor record and uses the current Person version for compare-and-swap, so edits through different roles cannot overwrite one another silently. A successful write and its audit event commit together. Include the requesting actor, source role, target Person, Center, and change type in audit. Keep the mobile value out of audit metadata. A stale write or uniqueness conflict returns a bounded conflict without another Person's identity or phone. Replaying an existing create request returns its original receipt.

## Compatibility and release

Guest intake currently reads and validates the Guest phone column. The cutover must move its read, search, writes, and adult intake validity to the Person value in the same release. Parent profile mobile edits and reads move to the new source while operational contacts and existing Parent login continue under their compatibility contract. Preserve the legacy sessions and PIN reset behavior. Student creation/edit must map the supplied value to its explicitly linked Person. An old Student may still have no mobile. Reconcile existing Guest/Parent mobile values only through explicit actor links and an authorized compatibility path. A legacy contact must never establish, merge, or verify a Person. The cutover must account for any old Parent login alias that collides with a different Person before enabling that Person for independent login.

## Schema candidate (MIG-TBD)

Existing Person rows remain nullable. The application parser produces international phone format. The database checks the stored shape and enforces uniqueness across all Person rows. The following is the unnumbered candidate for ledger review.

```sql
ALTER TABLE persons ADD COLUMN mobile TEXT
  CHECK (
    mobile IS NULL OR (
      substr(mobile, 1, 1) = '+'
      AND substr(mobile, 2, 1) BETWEEN '1' AND '9'
      AND substr(mobile, 2) NOT GLOB '*[^0-9]*'
      AND length(mobile) BETWEEN 3 AND 16
    )
  );

CREATE UNIQUE INDEX idx_persons_mobile_unique
  ON persons (mobile)
  WHERE mobile IS NOT NULL;
```

## Parent-linked first PIN activation

For the current Parent-compatibility flow under PAP-1832 · PNR-IDENTITY, PAP-1885 · Parent-linked Afterschool User & PIN contract, and PAP-2211 · Person-linked Piner User, authorized BO first-time PIN issuance does not require contact `verified_at`. The Parent must remain active and have exactly one primary, non-retired PHONE that is not owned by another Parent. On the Person path, Core also requires an explicit active Parent↔Person link and an exact match between the normalized primary Parent phone and canonical `Person.mobile`. Selected-Center authorization, no-existing-credential checks (including REVOKED rows), atomic issuance, idempotency, and audit remain required.

Initial issuance does not set or fabricate `verified_at`. Phone verification is deferred to a later phase. Reset and recovery continue to require the existing verified-contact contract. This exception does not enable independent Student/Guest login; those accounts still require evidence that the current Person.mobile binding has been verified before credential activation.

## Independent login

An authorized profile edit establishes the current mobile value. Independent Student/Guest login additionally requires evidence verifying the current binding and explicit credential activation under PAP-1884 · Person-principal Piner accounts. The verification evidence must correspond to the exact binding so it cannot survive a number replacement or a change back to an earlier value. PIN issue/reset manages credentials. Core must keep Student/Guest independent login unavailable until the authoritative verification workflow is identified and integrated.
