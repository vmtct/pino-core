# pino-core

Canonical PINO domain/runtime layer implemented as a TypeScript Cloudflare Worker with D1 persistence.

## Role

`pino-core` owns canonical IDs, domain rules, transactional state, audit events, and stable application contracts for PINO capabilities that have been migrated into Core. It is a modular monolith: one deployable Worker and one D1 database per environment, with explicit module boundaries.

Current business modules include identity, intake, delivery, catalog, membership, access policy, booking, and media foundations. The repository is no longer foundation-only.

`pino-web` and `pino-team-os` are application surfaces. They may still use Notion for explicitly unmigrated CMS or operational domains, but they must not redefine Core-owned canonical domain rules or identities.

## Start here

For architecture-aware work, read in this order:

1. `AGENTS.md`
2. `docs/system-context.md`
3. `docs/principles.md`
4. `docs/architecture.md`
5. accepted records in `docs/adr/`
6. the relevant module source and tests

Do not infer architectural intent from implementation alone when an accepted ADR exists.

## Local verification

```sh
npm install
npm run types
npm run migrate:local
npm run verify
```

Environment creation, remote migrations, deployment, and production mutation are separate operational actions and must follow the repository's environment and migration documentation.
