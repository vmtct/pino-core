---
title: Piner Member Experience F0 Consumer Runtime Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: piner-member-experience
spec_status: APPROVED
implementation_status: NOT_STARTED
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
authority: Implementation handoff subordinate to the approved Piner Member Experience spec and Piner Slice F0 readiness plan
parent_spec: docs/features/approved/piner-member-experience.md
---

# Piner Member Experience F0 Consumer Runtime Handoff v1

## Purpose

Define the first production-shaped Piner consumer slice without allowing the browser application to become a second source of learner, commercial, entitlement, Journey, Home, Collection, or participation truth.

The target loop remains:

`Parent PIN -> authorized Parent/Student -> Piner Home -> Journey -> canonical next action -> owning action surface -> refresh from Core`

This handoff is `READY_FOR_IMPLEMENTATION` after the 2026-08-29 prerequisite re-check recorded in `piner-member-experience-f0-readiness-audit-2026-08-29.md`. It authorizes F0 implementation only and does not authorize merging Piner source into the auto-deploying production `pino-web/main` branch.

## Scope

When this handoff is promoted to `READY_FOR_IMPLEMENTATION`, implementation may:

- expose a browser-facing Piner shell in `pino-web` for one authenticated Parent household;
- support Parent PIN login, mandatory temporary-PIN replacement, session restore and logout through a host BFF;
- list only Students currently authorized through the authenticated Parent's active Guardian relationships;
- keep exactly one active Student context at a time;
- consume typed Core Journey and Home read contracts for the active Student;
- render `Trang chủ`, `Hành trình`, `Thành quả`, and `Khám phá` destinations while allowing `Thành quả` to remain canonical-empty/degraded in F0;
- forward member actions only to their owning canonical Core contract after that action contract is explicitly available;
- refresh Home/Journey from Core after an owning action succeeds rather than mutating learner/business state optimistically in the browser;
- preserve source-level tests for auth-cookie isolation, sibling isolation, fail-closed dependencies and no legacy fallback.

Existing `pino-web` PRs #37 and #38 are implementation evidence for the auth/BFF and Parent PIN shell. They are not production merge authority and must be reconciled against current `pino-web/main` before any later integration.

## Non-goals

This F0 handoff does not authorize:

- a Piner-owned D1 business ledger;
- browser-side Journey level/progress calculation;
- browser-side Home priority or next-action selection;
- copying Notion, prototype, fixture, Webflow, localStorage, Arrival, Attendance or raw Evidence state into member truth;
- creating Collection/Achievement truth from UI activity;
- Piano Practice, Campaign CMS, complete Collection lifecycle, rewards, companion/world persistence, streaks or engagement pressure;
- reviving legacy OTP as the canonical Parent login factor;
- direct browser calls to a public Core Worker URL;
- public Core ingress;
- a production `pino-web` merge, service binding, route, domain, secret, D1 migration or traffic cutover.

## Dependencies and prerequisites

The 2026-08-29 readiness audit re-checked all of the following against then-current main branches and the isolated non-production topology:

1. `member-authentication` exposes the canonical Parent PIN/session + Guardian-authorized Student contracts required by F0.
2. `recurring-learning-commercial-spine` is locally integrated for the commercial/access facts consumed by Home/action projections.
3. `learner-journey` exposes its approved Path-native member read contract.
4. `piner-home-scene` exposes its approved deterministic member Home read contract.
5. `open-studio-plg` and any recurring/member-content action used by F0 expose typed member-safe action/read contracts; OpenStudioPass remains distinct from Subscription/Enrollment/HouseMembership.
6. the private `pino-web -> ParentMemberControlPlane` transport is available in the target non-production integration environment.
7. a separate non-production runtime topology exists so integration proof does not require merging Piner code into auto-deploying `pino-web/main`.
8. current `pino-web` branch evidence is rebased/reconstructed from current main and passes its own production build and Piner contract tests.

Missing Collection implementation is not an F0 blocker; `Thành quả` may remain an explicit canonical-empty/degraded state.

## Module and ownership boundary

`pino-web` owns presentation, browser interaction and the host BFF only.

`pino-core` owns:

- Parent authentication/session truth;
- Parent -> Student authorization;
- Student identity;
- commercial/access truth;
- Session/Booking/Participation/Attendance/Visit truth;
- Open Studio Pass/listing/action truth;
- Journey truth;
- Home composition and next-action selection;
- member-content access and every business mutation.

The consumer may cache display data only as non-authoritative presentation state. No consumer table, cookie, localStorage value, URL parameter or React state may become business authority.

The Home read model depends on its owning Core domain sources. It must not depend on `piner-member-experience` as a runtime/domain prerequisite. Piner Member Experience is the consumer of Home, not an upstream source for it.

## Canonical model and contracts

### Browser/BFF routes

The bounded consumer facade may expose host routes equivalent to:

- `POST /api/piner/auth/login`
- `POST /api/piner/auth/change-pin`
- `GET /api/piner/session`
- `POST /api/piner/logout`
- `GET /api/piner/students`
- `GET /api/piner/students/:studentId/journey`
- `GET /api/piner/students/:studentId/home`

Exact URL vocabulary may follow the existing `pino-web` adapter if semantically equivalent.

### Session boundary

Core bearer/session material returned through the private binding must be converted at the host boundary into secure host-only cookies. Browser JavaScript must not receive or persist the canonical Core bearer token.

The existing source evidence uses separate cookies for:

- full member session;
- temporary PIN-change authorization.

The temporary PIN-change authorization must never be accepted as a full member session.

### Household and Student context

The authenticated Parent session identifies the Parent principal. Student list/read calls return only Students currently authorized by active Guardian relationship.

An active Student selection is presentation state only. Every protected Student read/action re-authorizes the requested Student server-side.

Sibling switch must replace all Student-owned projections as one consumer transition. A Journey/Home response for Student A must never remain visible under Student B after the switch completes.

### Journey

The browser consumes the canonical Journey DTO. It may format labels and visuals but must not calculate a global learner level, mastery, completion percentage or next learning target from Attendance, Evidence or historical fixtures.

`NO_ACTIVE_JOURNEY` is a valid canonical state, not permission to infer a Journey locally.

### Home

The browser consumes the canonical Home scene including its primary action. It does not reproduce the resolver priority in frontend code.

`DEGRADED`/neutral Home is valid. If Home cannot safely resolve because a higher-priority source is unavailable, the consumer must preserve that degraded state rather than manufacture a lower-priority CTA.

### Collection

F0 may return/render canonical empty/degraded `Thành quả`. The consumer must not synthesize Collection items from raw Evidence, Attendance, Journey milestones, uploads or prototype assets.

## Persistence and migration

This consumer handoff creates no Piner-owned canonical business schema.

Browser persistence rules:

- no session token in localStorage/sessionStorage/IndexedDB;
- active Student id may be ephemeral presentation state and must never bypass server authorization;
- cached member DTOs, if later introduced, must be bounded, non-authoritative and cleared/replaced across logout and Student switch;
- no offline mutation queue is authorized in F0.

Core persistence/migrations remain owned by their feature handoffs. This document does not allocate a migration number or authorize any D1 migration.

## Access and trust boundary

Trust path:

`browser -> pino-web host BFF -> private Core service binding -> ParentMemberControlPlane/owning member contracts`

Requirements:

- login input may contain phone + PIN, but browser-supplied Authorization headers are never trusted as canonical member authority;
- protected BFF routes require the host HttpOnly session cookie and fail closed before Core when missing;
- BFF strips public CORS-style authority assumptions and forwards only bounded safe headers/body fields;
- Core revalidates session and Guardian-based Student authorization on every protected Student read/action;
- unauthorized Student ids return a stable authorization/not-found-safe failure and no sibling data;
- member reads never expose staff-only notes, audit payloads, workforce data, raw Evidence or privileged operational fields;
- deep-linked actions authorize again in their owning domain; Home/Explore visibility never grants mutation permission.

No TOS/BO staff permission is used as Parent/member authorization.

## Lifecycle and time

The consumer does not create a parallel member/Journey/Home lifecycle.

- Parent session expiry and PIN-change authorization expiry come from Core auth semantics.
- Journey effective/version clocks come from Journey.
- Home evaluation time and 4-hour / 24-hour priority semantics come from Home.
- Session/local-time semantics come from Delivery/Center owners.
- commercial Pause/end/re-entry effective time comes from recurring-learning commercial owners.

The browser may format timestamps in the user experience but must not decide business state from formatted local strings.

## Mutation safety, idempotency, and concurrency

F0 shell reads are read-only.

For supported member actions:

- use the owning Core command;
- preserve caller/client idempotency keys when the owning contract requires them;
- do not optimistically modify canonical Home/Journey/commercial/pass state in the browser;
- after success, invalidate/refetch affected typed reads;
- same action retry must follow the owning command's idempotency semantics;
- a sibling switch or logout aborts/invalidates in-flight Student-owned rendering so late responses cannot overwrite the new context.

Logout clears local host session cookies only in accordance with the bounded adapter contract and must not claim Core revocation succeeded when Core failed.

## Audit and provenance

Consumer navigation/read rendering is not a canonical business audit event.

Business mutations retain the owning Core domain audit/provenance rules. Browser analytics, if later added, are telemetry only and never Journey, Attendance, Achievement, Collection or commercial truth.

Correlation/request ids from the BFF/Core path should be preserved for diagnostics without exposing private internals to the browser.

## Policy and configuration implications

F0 introduces no new Founder-configurable business policy.

- Home priority values remain Home policy.
- access/eligibility policy remains in owning domains/Policy Center.
- consumer endpoint names, cache TTLs, build environment, service binding names and visual copy are deployment/presentation configuration, not learner policy.

Any future configurable Piner shell behavior that changes business eligibility, learner state or action priority requires an owning-domain policy contract rather than a frontend flag.

## Team Surface Decision

NOT_APPLICABLE. This handoff targets the member-facing `pino-web`/Piner surface, not TOS or BO navigation. Staff operational surfaces remain independently governed.

## Errors and observability

The consumer must distinguish at least:

- unauthenticated/expired session;
- temporary PIN change required;
- Student no longer authorized;
- private member Core binding unavailable;
- Journey unavailable versus `NO_ACTIVE_JOURNEY`;
- Home `DEGRADED` versus resolved Home;
- owning member action unavailable/denied/conflicted;
- malformed contract response.

Rules:

- fail closed on auth/binding failures;
- never fall through protected Piner routes to legacy member/public authority;
- no fixture/Notion/prototype fallback in production-shaped code;
- user-facing messages remain bounded and do not leak secrets, internal stack traces, D1 details or staff-only data;
- preserve request/correlation ids where available.

## Required tests

Before promotion/integration, automated coverage must prove:

1. authenticated Core session token becomes a Secure + HttpOnly + host-only cookie and is absent from browser JSON;
2. temporary PIN-change authorization is separate from full member session;
3. browser Authorization spoofing cannot override the host cookie/member session;
4. protected routes fail closed without required cookie or private binding;
5. unknown protected Piner routes/methods do not fall through to legacy authority;
6. unauthorized sibling Student id is rejected server-side;
7. Student switch replaces Journey/Home projections without cross-sibling leakage or late-response overwrite;
8. Journey renders canonical `READY` and `NO_ACTIVE_JOURNEY` without frontend mastery inference;
9. Home renders canonical resolved and `DEGRADED` states without frontend priority recomputation;
10. Collection canonical-empty state contains no synthesized learner outcome;
11. OpenStudioPass is never presented/calculated as Subscription, Enrollment or HouseMembership;
12. owning action success triggers canonical refetch; UI state changes only because Core state changed;
13. unavailable Core member service yields bounded fail-closed UI;
14. current production build succeeds with no Piner runtime merged into production unless a separate gate explicitly authorizes it.

## Validation commands

At minimum on current branches:

Core governance/runtime dependencies:

```bash
npm run types
npm run migrate:local
npm run verify
```

Pino Web consumer branch:

```bash
bun install --frozen-lockfile
node --test --experimental-strip-types test/piner-member-core-adapter.test.ts
bun run build
```

Use repository-current equivalents if package scripts change; do not weaken the tests merely to preserve historical branch code.

## Rollout and rollback safety

### Integration sequence

1. keep Core owner contracts independently validated;
2. reconstruct/rebase Piner BFF + shell from current `pino-web/main`;
3. validate in a non-production integration topology using private Core binding;
4. prove Parent PIN -> Student -> Home/Journey reads with bounded canonical data;
5. prove one owning action + canonical refresh only after its owner contract is ready;
6. perform an independent audit;
7. request a separate Founder production merge/deploy/binding/traffic gate.

The auto-deploying `pino-web/main` must not be used as the staging mechanism.

Rollback before production is branch/runtime disposal. No production rollback plan is implied because production release is not authorized here.

## Implementation stop conditions

Stop and report rather than invent behavior when:

- `recurring-learning-commercial-spine` is not locally integrated for required F0 facts;
- Journey or Home owner contract is missing, blocked, incompatible or unavailable in the target integration environment;
- current Core member transport requires public ingress rather than private binding;
- the only proposed staging path requires merging Piner into production `pino-web/main`;
- Parent->Student authorization cannot be enforced server-side;
- an action requires browser-side eligibility/progress/business inference;
- pino-web branch evidence conflicts with current main/runtime contracts;
- implementation would persist canonical Piner business truth outside Core;
- a production secret, D1 migration, binding, route, domain, deploy or traffic cutover is required without separate Founder authorization.

## Definition of Done

This F0 consumer slice is implementation-complete only when:

- Parent PIN login/change/restore/logout works through the private BFF transport in the approved non-production integration environment;
- authenticated Parent sees only currently authorized Students;
- one active Student drives all private learner reads;
- Home and Journey render only typed canonical Core projections;
- Home primary action is Core-derived;
- sibling isolation and late-response safety are automated-tested;
- Collection is canonical-empty/degraded unless its owner is implemented;
- at least one approved owning action can round-trip and Home changes only after Core canonical state changes;
- no browser/business fallback to Notion, fixtures, prototypes or legacy member authority exists;
- full Core and pino-web validation suites are green;
- independent audit finds no unresolved P0/P1 authority/security drift;
- production remains unchanged until separately authorized.

## Independent audit

Before staging readiness and again before any production gate, perform a fresh audit across:

- approved Piner Member Experience spec;
- member-authentication handoff and private `ParentMemberControlPlane` boundary;
- Journey and Home handoffs;
- recurring-learning/Open Studio/member-content owning contracts;
- current pino-web adapter/UI source;
- tests and Cloudflare runtime configuration.

The audit must explicitly verify authority direction: **Core domain owners -> Home/Journey read models -> Piner consumer**. Piner presentation must never become an upstream dependency for Home/Journey business truth.
