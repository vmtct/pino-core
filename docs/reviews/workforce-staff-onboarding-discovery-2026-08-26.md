# Workforce Staff Onboarding discovery — 2026-08-26

This note records pre-implementation discovery only. It is not product or implementation authority.

## Confirmed current state

- TOS is already attached to `pino-team-os` and protected by Cloudflare Access.
- The existing live-TOS readiness probe can verify Worker/perimeter provenance but the current Team credential cannot perform aggregate production D1 reads; the read attempt fails closed with HTTP 403.
- Core already contains native StaffMember creation, Access User creation with an unbound Cloudflare Access email identity, explicit role assignment, explicit StaffMember linking, and first-login provider-subject binding.
- Current BO/Workforce transports do not expose one complete StaffMember + Access User + role + link onboarding composition.
- Founder Access remains valid without a StaffMember under the approved greenfield bootstrap contract.
- Workforce identity is greenfield-only. Notion Staff/User data must not be used as a programmatic import, mapping, provenance, or runtime authority.

## Consequence

The next material gap is an approved greenfield staff-onboarding administration contract, not a Notion Staff migration and not another public Core endpoint. `docs/features/proposals/workforce-staff-onboarding.md` is the proposal authority candidate for Founder review.

No production mutation, deployment, BO attach, staff provisioning, or Codex implementation is authorized by this discovery note.
