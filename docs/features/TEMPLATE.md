---
title: Feature name
spec_status: PROPOSED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Proposal; not implementation authority
surfaces: pino-web, pino-team-os
related_adrs:
code_modules:
---

# Feature name

## Intent

Why this capability exists.

## Behavior

What users and systems can do.

## Domain Rules

Rules that must remain true across surfaces.

## UX Implications

What application surfaces need to communicate or enforce.

## Access Control

Required when a TOS/internal capability reads non-public data or performs privileged actions. If not applicable, state why.

### Actors

Who performs the protected operation.

### Permissions

Stable `domain.resource.action` permission keys required per operation.

### Scope

Which scope types apply and how the target resource resolves to scope.

### Context Rules

Resource-specific constraints beyond permission + scope.

### UI Visibility

What is shown, hidden, or disabled from effective access. UI visibility is not authorization.

### Server Enforcement

Which server reads/mutations must call the canonical authorization boundary.

### Audit Events

Which privileged mutations emit which event types.

### Explicit Deny Cases

Expected forbidden scenarios, including direct server/API calls that bypass the UI.

## Acceptance Criteria

- Observable outcome 1.
- Observable outcome 2.

## Non-goals

What this feature explicitly does not own.

## Related

Links to relevant feature specs and ADRs.
