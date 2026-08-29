# Environments

| Environment | Worker | D1 database | Data policy |
| --- | --- | --- | --- |
| Local | local runtime | local simulated `pino-core-dev` | disposable fixtures |
| Development | `pino-core-dev` | `pino-core-dev` | synthetic only |
| Staging | `pino-core-staging` | `pino-core-staging` | synthetic or approved sanitized data |
| Production | `pino-core` | `pino-core-prod` | production data; release changes require explicit approval |

`pino-core-staging` is provisioned and is the single canonical long-lived staging environment. Source configuration in `wrangler.jsonc` is authoritative for its Worker, D1, R2 and non-secret environment bindings. Staging remains isolated from production resources.

Feature-specific remote environments are temporary infrastructure only. They are permitted when destructive fixtures or bounded remote E2E need stronger isolation than canonical staging; they require an owner and retirement condition and must not become a second permanent staging lane. See [Staging environment governance](./staging-environment-governance.md) and `ops/staging-resource-registry.json`.

Development media uses the `MEDIA` binding to the `pino-media` R2 bucket. Public delivery is rooted at `https://assets.pinohouse.art`; synthetic verification objects must use `dev/smoke/` and be removed after verification.

Production migrations and deployments always require explicit Founder approval. CI performs local validation only and must not provision production resources. The exact-SHA production release contract is defined in [Production Release Governance](./production-release-governance.md).

No staging authorization implies production authorization. Feature test infrastructure must never reuse production D1, R2, routes, domains, secrets or application data.
