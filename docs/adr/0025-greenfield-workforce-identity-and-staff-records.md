---
title: Greenfield Workforce Identity and Staff Records
spec_status: APPROVED
implementation_status: IMPLEMENTED
---

# ADR 0025: Greenfield Workforce Identity and Staff Records

Status: Accepted — 2026-08-20

## Decision

Supersede Staff/User legacy import. Rewrite unapplied `0011` to contain only native Staff profile and private-document metadata. Keep `0010` and generic `legacy_id_mappings`, but remove all Workforce/Access dependency on mappings.

## Rationale

No shared/staging/production database applied `0011`; repository policy permits editing before shared apply. The clean rebaseline avoids permanent source-only schema while preserving fresh `0001..0011` setup.

## Consequences

User and StaffMember are native UUIDv7 records linked explicitly. Import/enrichment/provenance code is removed. Historical designs stay documented as superseded. A disposable local database that saw the former `0011` must be recreated; no shared reset is authorized.
