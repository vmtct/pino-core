# ADR 0012: Open Studio guest eligibility privacy exception

## Status

Accepted.

## Context

Piner authentication intentionally treats a phone number as an identifier rather than a credential. General member data and member actions require authenticated Parent context.

Open Studio acquisition has a different product constraint: a Free learner may already have a confirmed Open Studio booking consuming the current weekly Free allowance. If the public guest flow accepts another request before checking that state, PINO creates avoidable Staff work and a poor user experience because the request is already known to be ineligible.

Requiring OTP for every Open Studio guest merely to perform this narrow eligibility pre-check would add friction to the acquisition funnel.

## Decision

Approve a narrow privacy exception for the anonymous/public Open Studio guest flow.

After the guest enters a phone number, Core may evaluate the current weekly Open Studio eligibility without OTP and return only the minimum coarse result required to decide whether another Free Open Studio request may proceed.

The unauthenticated result may communicate the equivalent of:

- another Free Open Studio request may proceed; or
- this week's Free Open Studio is already confirmed and another Free request cannot be created.

When the weekly Free allowance is already consumed, the public surface blocks request creation before submission.

The public surface must not expose the Student identity, sibling identity, confirmed Session/activity, date/time, Journey, Collection, attendance history, payments, broader membership state, or other authenticated member data from phone alone.

Staff confirmation remains a separate operational gate for otherwise eligible submitted requests.

The blocked state may offer a generic Premium-discovery CTA. It must not promise an unapproved Premium Open Studio quantity, price, or billing behavior.

## Trust boundary

This exception does not convert phone number into an authentication credential.

Phone alone still cannot:

- establish a PINO Parent/member session;
- authorize a Student context;
- expose general member records;
- perform authenticated booking management;
- mutate Parent/Student profile data;
- authorize Journey, Collection, entitlement, or payment operations.

The exception is limited to the coarse weekly Open Studio eligibility result required by the anonymous acquisition flow.

Implementation must include reasonable rate limiting, abuse detection, and enumeration resistance appropriate to a public lookup surface.

## Rationale

This accepts a small, bounded privacy disclosure in exchange for materially lower acquisition friction and avoidance of requests that Core already knows are invalid.

The disclosure is intentionally less sensitive than full booking/member data and is limited to a binary/coarse eligibility outcome.

Keeping the decision in Core prevents `pino-web` from duplicating access policy or inventing its own pass state.

## Consequences

- Open Studio guest pre-check does not require OTP.
- The public flow can stop a known weekly-limit conflict before request creation.
- Staff only reviews requests that pass canonical eligibility pre-checking.
- General Piner/member authentication remains protected by OTP/session rules.
- Public lookup protections become an explicit implementation requirement.
- Future Premium upsell can link to a plan-comparison/upgrade surface once pricing and entitlement policy are approved, without changing this trust boundary.

## Invariants

- Core remains authoritative for weekly Open Studio eligibility.
- `eligibility`, `request`, `confirmation`, and `attendance` remain distinct states.
- The guest exception must never expand into general phone-number account lookup without a new approved decision.
- Detailed member/booking data still requires authenticated Parent context.

## Supersedes / superseded by

This ADR supersedes only the application of stricter pre-authentication privacy rules to the narrow Open Studio guest eligibility pre-check.

It does not supersede ADR 0005's canonical identity, guardian, Trial, or authenticated Parent-session boundaries, and it does not remove OTP requirements from Piner/member authentication.
