# Environments

| Environment | Worker | D1 database | Current repository state | Data policy |
| --- | --- | --- | --- | --- |
| Local | local runtime | local simulated `pino-core-dev` | available for local development | disposable fixtures |
| Development | `pino-core-dev` | `pino-core-dev` | configured with a non-placeholder D1 binding | synthetic only |
| Staging | `pino-core-staging` | `pino-core-staging` | D1 binding is still a placeholder and is not ready for use | synthetic or approved sanitized data only after provisioning |
| Production | `pino-core` | `pino-core-prod` | configured with a non-placeholder D1 binding | production data only under explicit production controls |

Development uses the `MEDIA` binding to the `pino-media` R2 bucket. Production also declares the `MEDIA` binding to `pino-media`. Public media delivery is rooted at `https://assets.pinohouse.art`; synthetic verification objects should use `dev/smoke/` and be removed after verification.

Do not infer remote readiness from an environment name alone. `wrangler.jsonc` is the repository configuration source for bindings, but remote resource existence, permissions, deployment state, and Cloudflare placement must be verified against the actual Cloudflare account before an operation that depends on them.

The current staging D1 UUID is an explicit placeholder. Staging must not receive remote migrations or deployment traffic until the real staging database is provisioned and the binding is updated through an approved change.

Development and production currently have non-placeholder D1 bindings in repository configuration. Their presence means the repository has moved beyond the earlier foundation-only assumption that all remote databases were still hypothetical.

Production migrations and deployments always require explicit Founder approval. CI performs validation only and must not provision or mutate remote production resources.

Environment isolation remains mandatory: local, development, staging, and production do not share canonical D1 state.
