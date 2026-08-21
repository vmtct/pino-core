# PINO System Context

This document defines the current cross-repository architecture and source-of-truth model.

## Repository roles

### `pino-core`

Canonical domain/runtime layer for capabilities migrated into Core. It owns canonical IDs, domain invariants, transactional state, audit events, and stable application contracts. It runs as a Cloudflare Worker with D1 per environment.

### `pino-web`

Public customer-facing application surface. It owns presentation, public funnel UX, web-specific composition, and web delivery concerns. For Core-owned Open Studio behavior it consumes/proxies Core public contracts. It may continue to read explicitly designated Notion-backed CMS/configuration data while those content domains remain outside Core.

### `pino-team-os`

Internal staff/founder application surface. It owns internal UX, authentication/session composition, and application-specific orchestration. Founder operations for Core-owned domains call the private Core service contract. Core-native Staff/User are greenfield and never Notion-backed; other domains require their own authority decision.

## Authority is per domain

Do not use a single global statement such as “Notion is the source of truth” or “D1 is the source of truth” for all PINO data.

Use this rule instead:

- If a capability has a canonical model and state in `pino-core`, Core/D1 is authoritative for that capability.
- If a capability is explicitly not yet migrated and the application still operates against Notion, Notion remains authoritative for that domain during the transition.
- CMS copy/images/configuration may remain Notion-backed independently of operational domain migration.
- Application caches, projections, UI state, and external IDs are never canonical merely because a surface depends on them.

## Current integration picture

```text
                         Founder / operators
                                 |
                         pino-team-os
                         /            \
          private Core service        Notion
          Core-owned domains      explicitly unmigrated CMS/ops
                    |
                pino-core
             canonical D1 state
                    |
          public Core contracts
                    |
                pino-web
              /          \
       public PINO UX     Notion CMS/config
```

`pino-web` currently contains a Core public adapter for Open Studio Session reads and registration submission. `pino-team-os` currently contains a typed private Core binding for Founder operations. These integrations are application adapters; canonical business rules remain in Core when Core owns the domain.

## Migration principle

Staff/User are an explicit greenfield exception: they have no legacy-data migration or cutover requirement. SQL schema migrations still apply.

Migration is domain-by-domain, not an all-at-once vendor replacement.

A migration should explicitly define:

1. the domain owner before migration;
2. the new canonical model and IDs;
3. legacy/external ID mapping;
4. cutover/read/write behavior;
5. rollback and verification expectations;
6. the documentation/ADR that marks the authority change.

Until a domain has completed this process, do not infer that its authority changed merely because another PINO domain moved to Core.

## Cross-repository change rule

When a change modifies a contract between repositories, update the relevant docs in every affected repo in the same delivery window. A repo-local README must not contradict accepted Core architecture or the actual integration boundary.
