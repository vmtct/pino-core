---
title: Piner Explore Session Types
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-core, pino-team-os
related_adrs: 0007, 0015
code_modules:
---

# Piner Explore Session Types

## Intent

Define the two physical-experience families shown together in Piner Explore while keeping access policy, age fit, Booking, guest/sibling Registration, confirmation, and attendance distinct.

Canonical session types remain:

1. `OPEN_STUDIO`
2. `PREMIUM_SESSION`

Learner-facing compact labels are:

- `OPEN_STUDIO` -> `Khám Phá`
- `PREMIUM_SESSION` -> `Premium`

`Open Studio` remains an intentional product/activity name and may still appear in titles or explanatory copy.

## Product doctrine

`Session type != access decision != age-fit decision != Booking != Registration != Attendance`.

For the authenticated current Student, an accepted session registration continues into canonical Booking lifecycle semantics:

`REGISTER -> Booking(PENDING) -> CONFIRMED | REJECTED | CANCELLED -> attendance later`.

A guest/sibling Registration is a distinct path used only when the Parent explicitly registers a different child rather than the currently authorized Student. It must not silently create a Booking for the current Student.

## Explore presentation

Explore shows upcoming `Khám Phá` and `Premium` sessions together.

The listing should support:

- filtering by `Khám Phá` / `Premium`;
- sorting by session day/time;
- visible Path and target-age context;
- strong date/time hierarchy;
- a primary `Đăng ký` action where the current access state allows interaction.

The two families remain visually distinguishable without relying only on color.

## OPEN_STUDIO / Khám Phá

Open Studio is the broad exploration family.

Learner-facing compact badge:

`KHÁM PHÁ`

The current Student may proceed only when canonical Core eligibility allows it.

Existing Free/Explore rules remain internally canonical where applicable, including active-booking and weekly-claim semantics. Learner-facing UI uses `Khám Phá`, not `Free` or `Miễn phí`.

## PREMIUM_SESSION / Premium

Premium Session is a deeper member-oriented physical experience.

Learner-facing compact badge:

`PREMIUM`

Current approved access projection:

- active Trial Premium -> Premium Session may be registered;
- active paid Premium -> Premium Session is visible but locked;
- expired Trial/Premium -> visible but locked;
- Attrition -> visible but locked;
- non-Premium Explore state -> visible but locked.

The locked state is an entitlement boundary, not an error and not a hidden card.

## Trial policy

Active Trial Premium intentionally exposes the fullest Explore experience.

During Trial:

- both `OPEN_STUDIO` and `PREMIUM_SESSION` may be registered when otherwise eligible;
- multiple Bookings may be created in the same weekly window;
- normal capacity, schedule-conflict, confirmation, cancellation, and attendance rules still apply;
- age-fit checks still run for `OPEN_STUDIO`.

If the current Student's stored age is outside the target age range of an Open Studio session:

- show a clear warning before proceeding;
- allow the Parent to acknowledge and continue for the current Student during Trial;
- preserve evidence that the age-mismatch warning was shown and acknowledged so PINO can audit the exception later.

The acknowledgment does not change the Student's stored age and does not imply the session is pedagogically ideal.

## Active paid Premium policy

Active paid Premium, including re-enrolled Premium, currently receives Explore access but not Premium Session booking access.

Approved baseline:

- `OPEN_STUDIO` / `Khám Phá` remains registerable according to the applicable Explore eligibility and active-booking rules;
- `PREMIUM_SESSION` remains visible but locked;
- the existing paid-Premium one-active-Explore-Booking weekly constraint remains applicable to current-Student Explore Bookings unless separately superseded;
- terminal Booking states release the active Booking slot according to existing policy.

This supersedes the earlier rule that active paid Premium could register both Open Studio and Premium Session under one shared quota.

## Expired Trial/Premium and Attrition

Expired Trial/Premium and Attrition share the same current Explore access projection while preserving different lifecycle provenance elsewhere:

- `OPEN_STUDIO` / `Khám Phá` may remain usable when Core eligibility permits;
- `PREMIUM_SESSION` is visible but locked;
- no new Premium learning progression is opened merely by Explore access.

## Age-fit policy

Every physical session may expose a target age range as canonical session metadata.

Piner compares the current Student's stored age with the session's target age before final registration.

Age fit is advisory product safety/context, not a substitute for canonical eligibility or capacity.

### Trial current-Student mismatch

For Trial, an Open Studio age mismatch produces a warning and explicit acknowledgment, then may continue as the current Student's Booking flow.

### Paid Premium / Expired / Attrition mismatch

For active paid Premium, expired access, or Attrition, if an Open Studio session does not match the current Student's stored age, the Parent may intentionally register a different child such as a sibling.

That branch must:

1. state that the current Student does not fit the target age;
2. require explicit acknowledgment that another child will attend;
3. collect at minimum participant name and age;
4. create a durable `Registration` for that other participant;
5. not create or mutate a Booking for the currently authorized Student.

The Parent-facing action remains understandable as registration for another child; internal systems may retain a Registration ID/audit record.

This guest/sibling Registration is not the previously rejected Open Studio `Request` entity. Current-Student registration still creates Booking(PENDING) directly after eligibility. Registration exists only because the participant is not the authorized Student bound to the current Piner context.

The final canonical Core schema and lifecycle for guest/sibling Registration must be resolved before production implementation. The prototype may validate the interaction without becoming source of truth.

## Registration CTA language

Use learner-facing CTA:

`Đăng ký`

For a current Student Booking, `Đăng ký` does not mean confirmed. Piner must still distinguish `PENDING` from `CONFIRMED`.

For a guest/sibling age-mismatch branch, the final action creates Registration rather than Booking and must make that distinction explicit in the confirmation state.

## Canonical implementation gate

Production implementation must represent access and participant identity canonically in Core rather than infer them from frontend labels.

Before runtime implementation, reconcile:

- Session / access-offer modeling;
- session target-age metadata;
- Trial versus active paid Premium versus expired/Attrition access decisions;
- Booking access-decision evidence;
- age-warning acknowledgment evidence;
- guest/sibling Registration identity and lifecycle;
- weekly Booking quota evaluation;
- capacity allocation for Booking versus Registration;
- cancellation/rejection release behavior.

Frontend labels, filters, and prototype counters are not canonical truth.

## Acceptance Criteria

- Explore shows both `Khám Phá` and `Premium` session families in one upcoming-session surface.
- Cards can be filtered by family and sorted by day/time.
- Session cards show Path and target-age context and a clear date/time hierarchy.
- Learner-facing compact access badges use `KHÁM PHÁ` and `PREMIUM`; do not use `Free` or `Miễn phí`.
- Eligible current-Student Open Studio registration continues to use canonical Booking lifecycle semantics.
- Trial can register both Open Studio and Premium Session and may create multiple Bookings in the weekly window subject to other constraints.
- Trial Open Studio age mismatch requires warning + acknowledgment, and acknowledgment is auditable.
- Active paid Premium, re-enrolled Premium, expired access, Attrition, and non-Premium states cannot create a Premium Session Booking under the current policy.
- Premium Sessions remain visible when locked.
- Active paid Premium may still register eligible Open Studio while respecting its applicable active-Booking weekly rule.
- Expired/Attrition may still use eligible Open Studio according to Explore policy.
- For active paid Premium / expired / Attrition, an Open Studio age mismatch may branch into explicit registration for another child.
- Guest/sibling registration collects name and age, records acknowledgment, creates Registration, and does not create a Booking for the current Student.
- `PENDING` remains distinct from `CONFIRMED` for current-Student Bookings.
- Production does not encode access, age-fit, Booking quota, or Registration identity purely in Piner presentation state.

## Prototype

V13 originally validated mixed Open Studio + Premium Session Booking behavior and the canonical Booking(PENDING) lifecycle.

V21 changed compact learner-facing access labels to `KHÁM PHÁ` and `PREMIUM`.

V23 supersedes the earlier prototype access projection for Explore review:

- filter by Khám Phá / Premium;
- sort by day/time;
- Trial exposes both families;
- paid Premium / expired / Attrition keep Premium sessions visible but locked;
- age mismatch is checked against stored Student age;
- Trial can acknowledge an age mismatch and continue current-Student Booking flow;
- paid Premium / expired / Attrition can use an explicit sibling/other-child Registration branch that collects name and age and does not create a current-Student Booking.

The prototype remains mock/presentation state and performs no Core/TOS writes.

## Related

- `piner-member-space.md`
- `piner-home-state-engine.md`
- `piner-open-studio-request-flow.md`
- `piner-membership-lifecycle.md`
- `piner-membership-lifecycle-provenance.md`
- `piner-ui-language-and-journey-context.md`
- `../current/membership-access-booking.md`
- ADR 0007 — Membership, access policy, and canonical Booking.
- ADR 0015 — Open Studio Booking lifecycle, Free active-booking guard, and cancellation provenance.
