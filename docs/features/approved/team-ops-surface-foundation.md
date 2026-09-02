---
title: Team Ops Surface Foundation
document_type: FEATURE_SPEC
feature_id: team-ops-surface-foundation
feature_kind: FOUNDATION
spec_status: APPROVED
implementation_status: IMPLEMENTED
foundation_review_status: COMPLETE
readiness_status: LOCAL_INTEGRATED
canonical_repo: pino-core
authority: Founder-approved Team Surface Doctrine v1 plus explicit Founder canonicalization approval on 2026-09-02
surfaces: pino-core, pino-team-os
related_adrs: none
code_modules: pino-team-os/app/components/tos-shell, pino-team-os/app
---

# Team Ops Surface Foundation

## Intent

Make the Founder-approved Team Ops information architecture and mobile shell a canonical platform foundation so later Workforce, Learning, Tasks, and Pinoria increments extend stable business app families instead of appending global routes feature-by-feature.

`PLT-TOS` owns presentation composition only. It does not own domain truth, permissions, persistence, task semantics, Attendance, learning evidence, or Pinoria business rules.

## F0 implementation evidence

F0 is locally integrated in `pino-team-os` through PR #274. The independently audited implementation candidate was `b4dfd825b69c30ea5964d9f1402ffc7cdc4fdc52` on Team main `9487dedebc7da1e19ef8d53b99773a623130e729`; exact-head GitHub validation and Workers Build checks passed, the full Team suite passed 213/213 tests plus typecheck/build, and the merge produced Team main `f13efccab4962d7a7766be6828dc28fdc75543ef`. Independent PRE-MAIN review returned `AUDIT_PASS_NO_P0_P1`.

This evidence closes source/local integration only. The Class C `AUTHN_OR_AUTHZ` release contract still requires full staging E2E, production preflight, controlled promotion, rollback readiness, production smoke, and explicit production authorization. The known Classroom Visit/Attendance responsibility debt remains outside F0 and is not represented as fixed.

## F0 approved behavior

TOS Home is a neutral launcher and today-awareness surface. Its global bottom navigation is exactly one Home entry plus the four approved app families:

1. `Ca làm` — Workforce self-service context.
2. `Lớp học` — mentor pedagogy context.
3. `Việc` — attention inbox that deep-links to owning domains and never becomes independent task truth by default.
4. `Pinoria` — Reception / center-wide Pinoria operations where authorized.

Entering an app family changes shell context:

- the Home footer is replaced by that app's contextual footer;
- contextual footer has at most five items;
- Home moves to the right side of the header;
- Back appears only for deeper detail;
- the contextual footer uses the app theme as an orientation cue;
- later feature increments extend a domain's contextual navigation rather than claiming a new global app slot.

Approved themes remain Home neutral violet, Ca làm blue, Lớp học green, Việc amber/orange, and Pinoria violet/fantasy.

TOS and BO remain separate application surfaces even while sharing `pino-team-os`. BO keeps its grouped desktop sidebar and does not inherit TOS bottom navigation.

## F0 scope boundary

F0 canonicalizes the shell/navigation composition and current route mapping. It does not change Core APIs, permissions, host entitlements, domain mutation semantics, or persistence.

Existing domain screens may still contain responsibility debt that predates F0. In particular, the current Classroom implementation contains operational Visit/Attendance actions that conflict with the broader Team Surface Doctrine pedagogy boundary. F0 does not silently redefine those actions as correct and does not remove them without a separately tested domain reconciliation. The feature remains eligible for later responsibility-boundary increments.

## Business extensibility rules

- New TOS functionality must first choose one approved app family unless Founder explicitly approves a global architecture change.
- A feature inside an existing family may add/replace contextual navigation within the five-item limit when its approved handoff defines the slot.
- Global app-family changes, a sixth global item, a new theme family, or collapsing TOS and BO require Founder review.
- Presentation placement never grants authorization.
- `Việc` aggregates actionable projections/deep links owned elsewhere; it must fail empty rather than invent local task truth when no projection exists.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity

`PLT-TOS` owns only Team Ops presentation IA/shell identity. Workforce, Learning/Participation, Pinoria, Open Studio, and other registered features keep their canonical entities and IDs. No new domain entity or alternate identifier is introduced.

### F2. Access Control, Actor Context, and Trust Zone

TOS remains staff-only and uses canonical `PLT-ACCESS` surface entitlement and feature authorization. Home/app visibility is UX only. Direct routes and APIs must enforce the same server-side rules they enforced before F0. No new permission key is introduced.

### F3. Lifecycle and Time

No domain lifecycle is created. Home may render the current local day for orientation using `Asia/Ho_Chi_Minh`; business time truth remains with owning domains.

### F4. Mutation Safety, Idempotency, and Concurrency

NOT_APPLICABLE: F0 adds no business mutation. Existing feature mutations keep their existing idempotency/concurrency contracts.

### F5. Audit and Change Provenance

No domain audit event is required for navigation. Source/PR history and independent audit provide change provenance for the presentation foundation.

### F6. Policy, Configuration, and Decision Ownership

`INVARIANT`: Home/global app-family architecture, contextual-footer replacement, max-five rule, TOS/BO separation, and presentation-not-authorization.

`POLICY`: NOT_APPLICABLE.

`OPERATIONAL_DECISION`: domain users choose an app/context; the shell does not decide business outcomes.

`DEPLOYMENT_CONFIG`: TOS/BO host routing, Access configuration, bindings, and release settings remain deployment configuration outside this feature.

### F7. Errors, Observability, and Operational Failure

Navigation must not hide runtime errors from owning screens. A missing future attention projection renders an honest empty state. No mock fallback becomes production truth. Existing request/error handling remains unchanged.

## Team Surface Decision

```yaml
surface: TOS
primary_device: MOBILE

tos:
  app_family: NONE
  entry_context: neutral Home above approved app families
  footer_items: [Home, Ca lam, Lop hoc, Viec, Pinoria]
  theme: Home neutral; domain theme after entry
  primary_action: choose work context
  capture_requirements: NONE

bo:
  sidebar_group: NONE
  subnavigation: unchanged grouped BO sidebar
  primary_layout: NONE

shared:
  permission_context: PLT-ACCESS remains authority; presentation is not authorization
  cross_domain_links: app families deep-link to owning feature routes only

founder_layout_review: APPROVED
```

## Success criteria

F0 is successful when current Team OS main can use `/` as the neutral TOS Home, Home exposes the approved app families, entering a domain replaces global navigation with centralized contextual navigation, Home remains available in the header, no contextual footer exceeds five items, `Việc` can exist without inventing task data, and automated boundary tests prevent feature PRs from reverting to route-list global footers.