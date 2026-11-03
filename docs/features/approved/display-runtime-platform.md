---
title: Display Runtime Platform
document_type: FEATURE_SPEC
feature_id: display-runtime-platform
feature_kind: FOUNDATION
spec_status: APPROVED
implementation_status: PARTIAL
foundation_review_status: COMPLETE
readiness_status: IMPLEMENTING
canonical_repo: pino-core
authority: Founder-approved 2026-09-29 generic TV runtime foundation, reconciled after independent review
surfaces: pino-core, pino-team-os
---

# Display Runtime Platform

## Scope classification
PLT-TV is the PLATFORM FOUNDATION for governed shared displays and TV runtimes. It owns display definitions, managed display devices, launch authority, and bounded runtime sessions. Content domains retain ownership of what a runtime presents.

## Intent
A Staff user opens TOS, sees only displays authorized for the current scope, and launches one display on the current browser. The resulting screen runs on opaque display-scoped authority rather than inheriting ambient Staff browser authentication.

Reception Pinoria is the first consumer. Its presence, House, Ward, Wish, Egg, and Ritual truth remains owned by existing Pinoria services.

## Behavior
- Core owns canonical DisplayDefinition, DisplayDevice, and DisplayRuntimeSession persistence.
- Code may provision canonical display definitions. Contract fields of a code-owned definition are immutable.
- TOS lists only displays for which the principal has tv.launch at the display GLOBAL or CENTER scope.
- Launch produces one opaque, expiring runtime token. Only its SHA-256 hash is persisted.
- Team converts the token into an HttpOnly, Secure, SameSite=Lax cookie and never returns the token to browser JSON.
- Generic TOS learning proxy routes cannot expose the launch operation; launch is available only through the dedicated TV facade.
- Runtime context derives scope from the persisted DisplayDefinition. Caller-provided center authority is never accepted.
- Managed devices may be registered and changed from BO. A non-ACTIVE managed device ends all linked ACTIVE runtime sessions.
- Runtime operations fail closed when the session, display, or linked managed device is no longer active.
- The first PINORIA_HOUSE adapter composes existing Pinoria snapshot, events, and presentation services without changing their domain truth.

## Canonical model
DisplayDefinition: key, display name, runtime type, scope type/id, orientation, target aspect ratio, definition version, lifecycle status, configuration, sort order.

DisplayDevice: key, display name, optional Center, lifecycle status, optional compatible default display, observed viewport/orientation metadata.

DisplayRuntimeSession: display, optional device, launching Access user, token hash, effective scope snapshot, ACTIVE/ENDED/EXPIRED lifecycle, start/expiry/last-seen/end timestamps.

## Domain rules
1. Display scope is GLOBAL or CENTER and is server-authoritative.
2. tv.view is read authority; tv.launch is TOS launch authority; tv.manage is BO device-management authority.
3. BO display/device routes require BO surface entitlement in addition to the exact TV permission at the resource scope.
4. A CENTER display cannot be launched on a managed device belonging to another Center.
5. A CENTER default display cannot be assigned to a device in another Center.
6. Runtime tokens are opaque secrets and are never persisted raw or exposed by browser JSON.
7. Runtime session lifetime is bounded; v1 maximum is 12 hours.
8. INACTIVE or REVOKED device transitions end linked active runtime sessions.
9. Runtime calls do not trust a caller centerId; they derive the Center from the persisted display.
10. Presentation adapters preserve the existing Pinoria browser envelope while Core failures pass through unchanged.

## Team surface contract
- TOS: /tv launcher and /tv/[displayId] runtime host. These are Staff-session protected routes.
- BO: /bo/tvs plus governed /api/bo/tv routes.
- Legacy /pinoria-tv redirects to /tv.
- PINO_TV_RUNTIME_CORE is an explicit Team production service binding.
- Team host-boundary allowlists are authoritative routing controls and must include the TV routes before release.

## Platform Foundations Review

### F1. Domain Authority and Canonical Identity
Owner: pino-core display module. Canonical identities are DisplayDefinition, DisplayDevice, and DisplayRuntimeSession. Runtime content remains with its source domain. Reception Pinoria is a consumer, not the owner of PLT-TV.

### F2. Access Control, Actor Context, and Trust Zone
tv.view applies to BO and TOS reads; tv.launch applies to TOS; tv.manage applies to BO. Scopes are GLOBAL/CENTER. BO operations require canonical BO surface entitlement at the exact resource context. TOS launch begins from an authenticated Staff principal, but the running display uses only the opaque runtime session cookie. Public/default Core HTTP cannot issue display runtime authority. Generic TOS proxy launch is forbidden.

### F3. Lifecycle and Time
DisplayDefinition: ACTIVE to INACTIVE to ARCHIVED by future governed definition revisions; code-owned contract fields remain immutable in v1.
DisplayDevice: ACTIVE to INACTIVE and ACTIVE or INACTIVE to REVOKED. REVOKED is terminal for v1.
DisplayRuntimeSession: ACTIVE to ENDED or EXPIRED. Sessions expire after at most 12 hours. Device disable or revoke ends linked sessions immediately. All persisted instants are UTC ISO timestamps.

### F4. Mutation Safety, Idempotency, and Concurrency
Definitions are code-provisioned and DB-trigger protected for contract fields. Device writes validate exact Center/default-display compatibility and run under BO plus tv.manage authority. Device state transition and linked-session ending are one D1 batch. Runtime session stores only a token hash and immutable effective scope snapshot. Cross-Center launch and incompatible defaults fail closed.

### F5. Audit and Change Provenance
Privileged device registration, device update, and runtime launch append canonical audit_events transactionally with the mutation. Runtime session rows preserve launcher, display/device, effective scope, start, expiry, last seen, and terminal end state. Raw runtime tokens are excluded from audit payloads.

### F6. Policy, Configuration, and Decision Ownership
INVARIANT: server-owned scope, opaque token, no ambient runtime auth, no cross-Center device/display mismatch, no raw token persistence.
POLICY: none in v1.
OPERATIONAL_DECISION: authorized BO users register, disable, or revoke devices and choose compatible defaults; authorized TOS users choose which permitted display to launch.
DEPLOYMENT_CONFIG: Team service binding PINO_TV_RUNTIME_CORE and host-route allowlists. Deployment configuration cannot grant tv permissions.

### F7. Errors, Observability, and Operational Failure
Invalid, expired, or ended runtime authority returns a bounded authorization failure. Invalid device/display state or scope mismatch fails closed. Team runtime responses are no-store and preserve x-request-id. Presentation, snapshot, and event adapters do not infer success from malformed Core responses. Migration 0095 and Team binding inventory are release-gated.

## Acceptance criteria
- Authorized Staff sees only permitted TV definitions.
- Unauthorized GLOBAL/CENTER launch and BO management are denied.
- BO TV APIs additionally require BO surface entitlement at exact scope.
- Dedicated launch sets an HttpOnly cookie and browser JSON contains no runtimeToken.
- Generic TOS proxy cannot invoke display launch.
- Raw runtime tokens are absent from D1 and audit.
- Revoking or inactivating a managed device ends its active runtime sessions and subsequent runtime calls fail.
- PINORIA_HOUSE snapshot/events/presentation work through display-scoped runtime authority and preserve browser contracts.
- BO /bo/tvs and bounded TV API routes are accepted by the production host boundary.
- Team production release workflow includes a syntactically valid PINO_TV_RUNTIME_CORE binding entry.
- Migration 0095, permission registry, schema/auth epochs, focused tests, full CI, and independent review remediation evidence are green before handoff.

## Non-goals
Arbitrary digital-signage content authoring; remote screen control; public TV launch; replacing Pinoria domain services; long-lived device secrets; multi-tenant external display management; Production deployment from DEV.

## Related
- docs/platform-foundations.md
- docs/feature-governance.md
- docs/features/approved/tos-access-control.md
- docs/features/approved/display-runtime-platform-foundation-review.md
- docs/features/approved/display-runtime-platform-runtime-handoff-v1.md

## Current TV administration ownership — Founder 2026-11-03 (PAP-650 / PAP-1371)

[PAP-650](https://vmtct97.atlassian.net/browse/PAP-650) supersedes the earlier BO management allocation: HO is the sole TV administration/configuration surface for DEFAULT and every independently authorized CENTER scope. BO TV management is paused; existing BO source and release evidence remain historical during transition and are not removed by this amendment. TOS retains authorized Staff launch and TV remains presentation-only.

PAP-1371 adds only private FounderControlPlane GET reads for `pinoria/tv-config/{spatial|dialogue|policy}/{head|versions|version|active}`. The live `AccessService.authorizeFounderHo` gate and `pinoria.tv.config.view` permission apply independently to every GLOBAL/DEFAULT or exact CENTER request. Core's existing spatial/dialogue/projection services retain versioning and effective-resolution authority. No BO authorization fallback, public HTTP route, writer, role grant, schema or deployment change is introduced.

PAP-1012 owns the eventual HO read-only directory/diagnostics; PAP-1245 owns HO authoring. Center roster, device diagnostics, Team/HO BFF/UI integration and config writes are follow-up slices, not capabilities claimed by this read-contract change. Production release remains separately authorized.
