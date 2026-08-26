---
title: Workforce Staff Onboarding Discovery Evidence
document_type: REVIEW_EVIDENCE
feature_id: workforce-staff-onboarding
spec_status: APPROVED
canonical_repo: pino-core
authority: Review evidence; subordinate to approved Workforce Staff Onboarding spec
---

# Workforce Staff Onboarding discovery — 2026-08-26

This note records pre-implementation discovery and Founder decision evidence. The approved feature spec remains canonical implementation authority.

## Confirmed current state

- TOS is already attached to `pino-team-os` and protected by Cloudflare Access.
- The existing live-TOS readiness probe can verify Worker/perimeter provenance but the current Team credential cannot perform aggregate production D1 reads; the read attempt fails closed with HTTP 403.
- Core already contains native StaffMember creation, Access User creation with an unbound Cloudflare Access email identity, explicit role assignment, explicit StaffMember linking, and first-login provider-subject binding.
- Current BO/Workforce transports do not expose one complete StaffMember + Access User + role + link onboarding composition.
- Founder Access remains valid without a StaffMember under the approved greenfield bootstrap contract.
- Workforce identity is greenfield-only. Notion Staff/User data must not be used as a programmatic import, mapping, provenance, or runtime authority.
- `commandReplayEvidence` currently hashes the idempotency key and request fingerprint, but repository discovery found no general durable command-receipt store for this cross-module onboarding command.

## Founder decisions — 2026-08-26

Founder approved all remaining product decisions for v1:

1. **V1 full:** support both `STAFF_RECORD_ONLY` and `STAFF_WITH_ACCESS`, including later explicit access provisioning for an existing StaffMember-only record.
2. **Role mandatory:** every access-enabled onboarding/provisioning confirmation must include at least one explicit non-Founder role assignment; no roleless active Access User may be committed by this capability.
3. **Direct rollout:** no pilot/allowlist product gate. After independent audit, `PROD_READY`, and explicit production promotion, onboarding may be used for the full intended staff population.

## Technical consequence

The implementation boundary is a Core application coordinator that preserves Workforce and Access module ownership while committing access-enabled onboarding atomically. Existing high-level mutators must not simply be called sequentially because they currently own separate commits. Durable idempotency receipt/result evidence is required; a technical-only migration is authorized if no equivalent durable facility exists when implementation begins.

The BO surface is the administration entry point. TOS remains the staff work/self-service surface. No public Core endpoint, Notion importer, temporary bootstrap bypass, or Founder StaffMember is part of v1.

## Remaining operational evidence gap

This governance approval does not prove production Staff/User/role row state. Production aggregate verification remains blocked until a read-only D1 credential is available to the governed readiness probe. That credential gap does not block canonical runtime implementation, but it remains a production-readiness prerequisite.

## Governance handoff state

Founder decisions are fully resolved. Registry and generated feature index now classify `workforce-staff-onboarding` as `APPROVED` / `COMPLETE` / `READY_FOR_CODEX` and point to `docs/features/approved/workforce-staff-onboarding-runtime-handoff-v1.md`. This Founder-authored evidence commit exists to run the standard repository CI against that synchronized state.

No production mutation, deployment, BO attach, staff provisioning, or Codex implementation was performed by this discovery/governance work.
