# ADR 0033: Protected member media delivery

## Status

Accepted.

## Context

ADR 0008 established public media delivery from `pino-media` through `assets.pinohouse.art`. Piano Practice later required entitlement-gated sheet and worksheet bytes. An authenticated endpoint cannot protect an object that remains directly reachable through the public bucket, and sending a complete worksheet for client-side masking would expose locked left-hand material.

## Decision

Every Media Asset has one delivery class: `PUBLIC` or `PROTECTED_MEMBER`. Existing assets are classified `PUBLIC`; protected copies are registered explicitly. A single asset cannot change security meaning according to its reference context.

Protected member practice media lives in a dedicated private R2 bucket, separate from `pino-media`, `assets.pinohouse.art`, and `STAFF_DOCUMENTS`. The private bucket binding and expected bucket identity are deployment configuration. Protected assets have no public or signed URL in V1.

Member delivery uses one authenticated same-origin Worker proxy route rooted in Student, Repertoire, published Syllabus, Practice Page, and representation role. Every GET revalidates the Parent session, current Parent-to-Student authority, current publication and member-content capabilities, asset lifecycle/class, MIME allowlist, and exact private-bucket identity before streaming the object body.

Practice Page roles are `SHEET`, `WORKSHEET`, and `RIGHT_HAND_WORKSHEET`. The right-hand role references nullable `syllabus_practice_pages.right_hand_worksheet_media_asset_id`, a separately created right-hand-safe asset. Missing safe media is unavailable and never falls back to the complete worksheet.

V1 accepts only `image/webp`, `image/png`, and `image/jpeg`; it has no Range, HEAD, CORS, ETag/304, signed URL, raw MediaAsset route, or shared-cache behavior. Successful responses use `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`.

Staff ingest, protected object copying/cutover, private bucket creation, and production binding are deferred.

## Rationale

Asset-level classification prevents reference-context ambiguity. Physical bucket separation removes the direct-public-object bypass. Contextual Worker streaming reuses canonical member authorization and avoids a token system. A separate right-hand representation enforces access before bytes leave Core.

## Consequences

- Public brand/site/Open Studio media remains directly public and cacheable.
- New Practice Page media assignments require ready `PROTECTED_MEMBER` assets; public artwork assignments require `PUBLIC` assets.
- Legacy Practice Page references remain losslessly persisted after migration but cannot be streamed until protected copies are cut over.
- F1C3B2 must create and bind the private bucket, configure its expected identity, copy/register protected objects, and update references before production media delivery is available.

## Supersedes / superseded by

This ADR supplements ADR 0008. It supersedes ADR 0008 only for `PROTECTED_MEMBER` delivery; ADR 0008 remains authoritative for `PUBLIC` media.
