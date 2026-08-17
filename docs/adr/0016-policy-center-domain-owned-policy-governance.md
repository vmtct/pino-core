# ADR 0016 — Policy Center uses domain-owned policy semantics

## Status

Accepted

## Context

PINO needs Founder-configurable business policy to become explicit canonical state instead of being scattered across route constants, UI configuration, environment variables, documents, or human operating habit.

At the same time, centralizing all business rules into a generic rules engine would blur domain ownership, create one universal override/inheritance model that does not fit every domain, and make Policy Center a competing source of truth.

Workforce is the first domain creating a concrete need for versioned/effective-dated Founder policy such as Shift Templates, baseline staffing expectations, service levels, capacity rules, and fallback behavior. Other domains such as Membership, Open Studio, and Piner may introduce their own policy later.

## Decision

Create a Founder Policy Center architecture with these boundaries:

1. Policy Center is a unified Founder control-plane surface for discovery, editing, versioning, effective dates, history, impact preview, and audit.
2. Domain modules continue to own policy meaning, payload validation, resolution, composition, and runtime behavior.
3. Policy Center does not introduce a generic rules DSL, generic `if/then` engine, or universal target inheritance algorithm.
4. Feature design must distinguish `INVARIANT`, `POLICY`, `OPERATIONAL_DECISION`, and `DEPLOYMENT_CONFIG`. Only business `POLICY` belongs in Policy Center.
5. Policy history is versioned/effective-dated. Active historical versions are not edited in place or destructively deleted.
6. Policy targeting may reference canonical GLOBAL/CENTER/PATH/RUNNING_CLASS or future domain targets, but each domain defines how multiple policy inputs resolve or compose.
7. Policy management is protected through canonical Access Control using domain-oriented permissions.
8. Material policy lifecycle changes are audited.
9. Impact Preview, where useful, is supplied by the owning domain rather than a generic simulation engine.
10. Workforce is the first intended integration domain; other domains may join independently when real policy needs exist.

## Rationale

This creates one understandable Founder surface — "how PINO currently chooses to operate" — without centralizing business semantics into an enterprise rules platform before the business needs one.

It also preserves historical explainability: a future operational decision can retain the policy version that governed it even after Founder policy changes.

The four-way decision classification prevents accidental misuse:

- invariants remain architecture/domain rules;
- policies are intentional, versioned business choices;
- operational decisions remain dated domain actions;
- deployment configuration remains technical environment state.

## Consequences

Positive:

- Founder policy becomes explicit and historically reconstructable;
- application surfaces do not need to hard-code changing business policy;
- domains can evolve their own policy semantics without coupling to a generic rules language;
- Access Control and Audit integrate consistently with policy governance;
- Policy Center can grow domain-by-domain rather than requiring a large migration.

Trade-offs:

- there is no universal policy inheritance shortcut; domains must define resolution explicitly;
- domain-specific editors and validation contracts require some repeated adaptation;
- impact preview quality varies by domain;
- shared runtime policy persistence should only be introduced when implementation design proves it useful, rather than assumed by the docs alone.

## Non-decisions

This ADR does not approve:

- a generic workflow/rules engine;
- a no-code automation language;
- a universal approval system;
- a feature-flag platform;
- a deployment/secrets configuration UI;
- runtime schema/migrations for Policy Center.

Those require separate decisions if concrete needs emerge.

## Related

- `../platform-foundations.md`
- `../features/approved/policy-center.md`
- `../features/approved/tos-access-control.md`
- `../features/proposals/workforce-foundations-review.md`
