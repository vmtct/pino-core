# pino-core

Canonical PINO platform foundation: a TypeScript Cloudflare Worker, modular monolith, and D1 persistence layer.

## Scope

This repository currently contains platform foundations only: health endpoints, UUIDv7 canonical IDs, structured errors, D1 abstractions, legacy ID mappings, and append-only audit events. It contains no business-domain entities and has no Notion integration.

## Local verification

```sh
npm install
npm run types
npm run migrate:local
npm run verify
```

Remote resource creation, remote migrations, deployment, and GitHub publication are intentionally outside the current approval.

