---
title: Public Open Studio Acquisition Runtime Readiness
document_type: READINESS_PLAN
feature_id: public-open-studio-acquisition
spec_status: APPROVED
implementation_status: NOT_STARTED
readiness_status: NOT_READY
canonical_repo: pino-core
authority: Technical-readiness queue subordinate to the approved Public Open Studio Acquisition spec
parent_spec: docs/features/approved/public-open-studio-acquisition.md
---

# Public Open Studio Acquisition Runtime Readiness

## Purpose

Record the exact technical questions that must be closed before this feature receives a `READY_FOR_CODEX` runtime handoff.

This file is not implementation authorization.

## Required readiness decisions

1. **Public route-classification API**
   - request shape for normalized phone;
   - privacy-safe response limited to coarse `PUBLIC_LEAD | PINER_AUTH` (plus stable generic errors);
   - no Parent/Student/member payload;
   - rate/abuse protection and telemetry.

2. **Public acquisition quota**
   - canonical PINO-local week definition reused from platform time policy;
   - persistence/key semantics for phone-level acquisition history;
   - duplicate/retry interaction;
   - correction/override workflow and audit provenance;
   - response/copy contract that does not leak member state.

3. **Contact-first Public Lead Registration**
   - map onto or evolve current `lead_public_registrations` without inventing a canonical Student;
   - define minimum required public fields for the commercial funnel;
   - define later participant completion/check-in fields;
   - preserve one logical registration/idempotency semantics.

4. **Seat hold / capacity**
   - reuse current Core Registration/Session hold correctness;
   - define hold start/expiry for contact-first registration;
   - ensure final-seat race remains database-authoritative;
   - ensure cancel/expire/no-show release semantics remain owned by Registration/Session policy.

5. **Lead Contact Verification**
   - trusted Founder/TOS command for Zalo/manual verification;
   - exact state transition and whether verification is separate from confirmation;
   - actor/source/time provenance;
   - no member-session side effect.

6. **Existing-member redirect boundary**
   - safe internal check for whether a phone should route to PINO Space;
   - ambiguity/shared-phone behavior must fail privacy-safe;
   - route classification must not become Parent resolution/authentication;
   - integrate with `member-authentication` without exposing provider/session internals.

7. **pino-web cutover**
   - commercial site remains presentation + thin Core adapter;
   - retire legacy Notion-backed `/api/open-studio/book` rather than preserve its business logic;
   - retain low-friction phone-only UX for `PUBLIC_LEAD`;
   - route `PINER_AUTH` to the canonical Piner/PINO Space OTP entry;
   - keep production registration enablement behind explicit release governance.

8. **Regression/security tests**
   - new lead can submit with phone only;
   - existing member receives only coarse redirect result;
   - no Student/member data leak pre-auth;
   - public quota warning + correction path;
   - retry does not duplicate Registration;
   - capacity cannot overbook;
   - Zalo verification does not issue member session;
   - authenticated member flow never accepts public route result as authorization.

## Dependencies

- current Core Open Studio/Registration/Session capacity runtime as implementation evidence;
- approved `member-authentication` contract for the authenticated branch;
- approved `member-session-access` contract for future authenticated Student Booking;
- TOS authorization capability for trusted operational verification/correction commands where required.

## Readiness outcome

Remain `NOT_READY` until the items above are converted into an explicit runtime handoff with concrete persistence/API/transition/idempotency/audit contracts.
