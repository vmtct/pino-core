# PAP-2432 Private Portfolio reader integration

Source scope: PAP-1746 / PNR-APP-HUB, PAP-2432; accepted PAP-2377 M1A/B
and PAP-1854 contract freeze v2.2. This integration composes registered
`PSP-MEMBER` / `piner-member-experience` and `PLT-MEMBER-AUTH` /
`member-authentication`; it does not introduce another identity or publication
owner. The supplied current Jira handoff governs this narrow reader slice.

## Private Worker interface

Core exports `PrivatePortfolioReaderControlPlane` from `src/index.ts`.
The dedicated Identity Worker needs a Core service binding with that exact
entrypoint, then calls `binding.execute(request: Request, capability: string)`
and receives `Promise<Response>`. The implementation function is
`executePrivatePortfolioRequest` in
`src/transport/member/private-portfolio-transport.ts`.
There is no Core public HTTP route for these paths.

The Identity Worker supplies the real opaque member token in
`Authorization: Bearer <token>` and the server-held Portfolio capability as
the second RPC argument. The capability must never come from browser input.
The host BFF owns Secure/HttpOnly cookie handling, Origin/CSRF checks, rate
limits, session lifecycle, bounded media proxying and client pagination.
Do not forward raw session tokens or service capabilities to the browser.

## Deployment configuration

| Core key | Required value/purpose |
| --- | --- |
| `APP_ENV` | Exactly `development` or `staging`; production always denied |
| `PRIVATE_PORTFOLIO_READER_ENABLED` | Exactly `true`; absent/other values deny before auth or data/storage work |
| `PRIVATE_PORTFOLIO_READER_SERVICE_KEY` | Separate server secret, 32–256 characters, exact capability match |
| `DB` | Existing canonical identity/session/publication D1 binding |
| `MEMBER_MEDIA` | Existing protected attachment storage binding |
| `MEMBER_MEDIA_BUCKET_IDENTITY` | Existing expected bucket identity, checked by the pinned media reader |

Runtime admission is default-deny. Source explicitly tracks
`env.staging.vars.PRIVATE_PORTFOLIO_READER_ENABLED = "true"` in
`wrangler.jsonc`; root/development and Production leave the flag absent.
Production is always refused by the runtime, even if a flag or key is supplied.
The Staging flag alone cannot admit any auth, D1, publication or storage work:
Core must also have the separate capability configured and the caller must
supply a matching value. The capability is never a plaintext source var and
is intentionally absent from the required-secrets allowlist, so its absence
continues to fail closed until bounded operational bootstrap.

Wrangler infers the Staging-only flag as optional literal `"true"` in the base
Env. `PrivatePortfolioEnv` omits only that generated property before declaring
its optional string input, preserving missing/disabled configuration tests
without changing runtime authorization.

The normal governed `candidate-staging-deploy.yml` lane must validate and
deploy the exact reviewed source. Functional G4 additionally requires an
independently generated new `PRIVATE_PORTFOLIO_READER_SERVICE_KEY` in Core and
the dedicated Identity Worker, with a matching binding/caller capability.
Root coordinates that later bootstrap under current JIT/version fences; this
source change provisions no secret and performs no deployment.
`AFTERSCHOOL_PIN_BFF_ENABLED`, `AFTERSCHOOL_PIN_BFF_SERVICE_KEY` and
`PARENT_PIN_PEPPER` do not admit Portfolio operations. PIN login/change,
session, students and logout remain on `AfterschoolPinBffControlPlane`.
Keep the new capability independently generated and provisioned.

## Request and response DTO

Only `GET` is accepted. Exact private paths:

| Path | Query fields |
| --- | --- |
| `/private/afterschool/portfolio/subjects` | None |
| `/private/afterschool/portfolio/list` | Selection plus `limit`, optional complete cursor triple |
| `/private/afterschool/portfolio/detail` | Selection plus `postId` |
| `/private/afterschool/portfolio/media` | Selection plus `postId`, `attachmentId`, `editorialVersion` |

Selection is `program=AFTERSCHOOL&studentId=<canonical Student UUIDv7>` or
`program=MYTIME` with no Student. No caller-selected Person, Parent, Center,
bucket or object key is accepted. Unknown/duplicate fields and incomplete
cursors fail before private queries. IDs must be canonical; `limit` is 1–10;
versions are safe integers >=2. Cursor fields are `cursorPostId`,
`cursorOccurredAt` (canonical UTC ISO instant), `cursorEditorialVersion`.
Encode these fields using URLSearchParams; a cursor never grants access.

Subjects returns `{data: [{id, displayName}]}` from canonical
`ParentStudentAccessService` (displayName may be null for incomplete Person
data). It includes active same-Person Students and active Students under
current effective Guardian relationships after Center/enrollment loss.
Session and relationship access are rechecked before returning. It neither
widens `/private/afterschool/students` nor grants access to unrelated Students.
MYTIME uses only the authenticated Parent's own canonical Person.

List returns `{data: {items, nextCursor}}`; nextCursor is null or
`{postId, occurredAt, editorialVersion}`. Detail returns `{data: item}`.
Items use the unchanged `stablePortfolioPublicationCandidate` projection:
`postId`, `caption`, `occurredAt`,
`editorialVersion`, `media: [{attachmentId, position}]`.
Media returns validated image bytes with the pinned MIME type. Every result,
including errors, has `Cache-Control: no-store` and
`X-Content-Type-Options: nosniff`.

Admission disabled/production or missing storage returns 503; wrong capability
or invalid/restricted/expired/revoked session returns 401; invalid DTO returns
400; unknown path/method or unavailable publication/scope/media returns 404.
Do not depend on human error messages as a machine protocol.

## Preserved security and delivery limits

The real SQLite security suite runs with
`npm run test:pap2432-private-portfolio-reader`. Canonical `npm run verify`
executes it after the existing gates, immediately before final `npm test`, so the
governance CI job that excludes final sharded Vitest still executes this suite.

The short-session boundary retains the existing 30-day absolute upper bound.
Canonical Parent and Person/current Guardian relationships are freshly read.
Center/program provenance does not create entitlement. Program remains an
exact publication selector. Published/Hide, cross-Person isolation, stale
editorial version, READY protected media, bucket, MIME, size, SHA-256,
ETag/storage version and post-read revocation checks remain in the existing
composition/reader unchanged.

F1: Core Identity/Post/Media remain owners; no new persistent identity.
F2: independent private admission, authenticated ownership, default deny.
F3: existing session/Guardian/publication time semantics; no new lifecycle.
F4: read-only; existing repeated scope/publication/media checks retained.
F5: no new business mutation/audit or secret logging.
F6: admission keys/bindings are deployment config; ownership is an invariant;
publication is the existing editorial operational decision; no editable policy.
F7: bounded errors and no-store responses; dependency failure fails closed.

Source tests do not establish Staging G3/G4. Identity Worker binding/cookie,
native lifecycle, safe media proxy and pagination integration, exact deployed
SHA and authenticated Staging verification remain separate work. This source
change gives no merge, deployment, production or Founder Gate2 approval.
