# ADR 0018: Canonical Center identity and local business time

Status: accepted

## Context

Approved Access Control includes a `CENTER` scope and Policy Center supports Center-targeted policy, but Core did not yet have a canonical Center entity. Workforce also needs a stable source of local business timezone for Center-targeted shift policy.

The repository currently contains a single-center helper with `PINO_TIME_ZONE = "Asia/Ho_Chi_Minh"`. That is valid for existing Cần Thơ-only flows but is not sufficient as canonical identity or as the long-term source for Center-targeted policy interpretation.

## Decision

1. Introduce a minimal Core-owned `Center` reference entity under `src/modules/center`.
2. Center identity is an opaque Core UUIDv7 `CenterId`; display names, keys, hostnames, environment variables, and labels are never canonical identity.
3. Center stores an explicit IANA timezone.
4. V1 Center lifecycle is `ACTIVE | INACTIVE`; normal hard deletion is not supported once historical references exist.
5. V1 does not ship generic Center CRUD or a Founder Center Management UI.
6. The initial Center represents Cần Thơ with operator key `can-tho`, display name `Cần Thơ`, and timezone `Asia/Ho_Chi_Minh`.
7. The initial Center bootstrap/seed must be idempotent and must not derive the canonical ID from the key/name.
8. Existing single-center time helpers do not require a bulk refactor merely to land Center identity. However, all new Center-targeted behavior must resolve timezone from canonical Center context.
9. Timezone is treated as stable after operational history exists. A future timezone change requires a separate history/effective-time design rather than silent reinterpretation.
10. Center identity is reference data, not Founder Policy. Policy Center may target a Center but does not own Center semantics.
11. Room/facility identity remains separate and must not be inferred from Center.

## Consequences

- `CENTER:<id>` can be validated against canonical Core state.
- Policy Center can safely materialize `PA_EVENING_SHIFT @ CENTER` after Access Control runtime exists.
- Workforce can obtain Center-local timezone without adding new global hard-coded timezone assumptions.
- Future multi-center support can add another Center without changing identity semantics.
- Existing `PINO_TIME_ZONE` remains a compatibility helper for legacy/single-center flows until a concrete consumer justifies migration to Center-aware time helpers.
- No Center admin product, organizational hierarchy, Room model, or multi-center inheritance is created by this ADR.
