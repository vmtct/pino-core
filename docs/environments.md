# Environments

| Environment | Worker | D1 database | Data policy |
| --- | --- | --- | --- |
| Local | local runtime | local simulated `pino-core-dev` | disposable fixtures |
| Development | `pino-core-dev` | `pino-core-dev` | synthetic only |
| Staging | `pino-core-staging` | `pino-core-staging` | synthetic or approved sanitized data |
| Production | `pino-core` | `pino-core-production` | production data in a future phase |

Development media uses the `MEDIA` binding to the `pino-media` R2 bucket. Public delivery is rooted at `https://assets.pinohouse.art`; synthetic verification objects must use `dev/smoke/` and be removed after verification.

The UUIDs currently present in `wrangler.jsonc` are unmistakable local placeholders. They must be replaced with IDs returned by Cloudflare only after Founder approval to create the remote databases.

Production migrations and deployments always require explicit Founder approval. CI performs local validation only and must not provision remote resources.

No D1 location or jurisdiction has been selected. That decision must be reviewed before database creation.
