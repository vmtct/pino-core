# Environments

| Environment | Worker | D1 database | Data policy |
| --- | --- | --- | --- |
| Local | local runtime | local simulated `pino-core-dev` | disposable fixtures |
| Development | `pino-core-dev` | `pino-core-dev` | synthetic only |
| Staging | `pino-core-staging` | `pino-core-staging` | synthetic or approved sanitized data |
| Production | `pino-core` | `pino-core-prod` | production data; release changes require explicit approval |

Development media uses the `MEDIA` binding to the `pino-media` R2 bucket. Public delivery is rooted at `https://assets.pinohouse.art`; synthetic verification objects must use `dev/smoke/` and be removed after verification.

Staging integration source is prepared but the remote environment is not provisioned. Its D1 and Zalo App ID use deliberate, non-deployable F1P2 markers rather than fake identities. The reviewed [staging integration runbook](./staging-integration-runbook.md) defines the later materialization order. Development remains locally usable without Zalo credentials or a private member-media binding; production behavior and resources remain unchanged by this source-preparation slice.

Production migrations and deployments always require explicit Founder approval. CI performs local validation only and must not provision remote resources. The exact-SHA production release contract, including the current branch-protection compensation, is defined in [Production Release Governance](./production-release-governance.md).

No D1 location or jurisdiction has been selected. That decision must be reviewed before database creation.
