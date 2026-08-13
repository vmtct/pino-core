# ADR 0008: R2 media foundation

## Status

Accepted.

## Decision

Media bytes live in the `pino-media` R2 bucket and public delivery uses `https://assets.pinohouse.art`. D1 stores provider-neutral asset metadata in `media_assets`; it never stores bytes or derived public URLs. Application code depends on the `MediaStorage` port, while the infrastructure adapter alone knows Cloudflare R2 types.

There is no public upload endpoint. Media ingestion remains an internal, trusted operation until authorization and editorial workflows are explicitly approved.

## Object-key contract

Reserved prefixes are:

- `site/homepage/<opaque-name>.<ext>`
- `site/open-studio/<opaque-name>.<ext>`
- `site/about/<opaque-name>.<ext>`
- `site/shared/<opaque-name>.<ext>`
- `syllabus/<canonical-syllabus-id>/thumbnail.<ext>`
- `syllabus/<canonical-syllabus-id>/cover.<ext>`
- `syllabus/<canonical-syllabus-id>/gallery/<opaque-name>.<ext>`
- `dev/smoke/<opaque-name>.<ext>`

Keys must not contain Notion IDs, contact identifiers, or mutable titles. Syllabus keys are reserved structural policy only; this phase does not create a Syllabus domain.

## Consequences

The same domain/application contract can be backed by another object store. A future provider migration changes the adapter and metadata provider values rather than public or business-domain code.
