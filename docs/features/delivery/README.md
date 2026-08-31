# Feature Delivery Checkpoints

This directory stores optional, version-controlled delivery checkpoints for governed PINO features.

A checkpoint is durable handoff memory for coding sessions. It is **evidence**, not implementation or deployment authority.

Rules:

- filename: `<featureId>.json`;
- `featureCode`, `featureId`, and `domain` must match the Core feature registry;
- missing evidence means `UNKNOWN`, never PASS;
- a recorded PASS becomes stale when its source SHA/artifact or required dependency changes;
- `npm run delivery:enter` reconciles checkpoint Git assumptions with current repository state;
- production still requires the normal explicit release/audit gates;
- never store secrets, tokens, raw credentials, or synthetic-user passwords/PINs here.

Supported delivery values are `NOT_STARTED`, `IN_PROGRESS`, `PASS`, `FAIL`, `BLOCKED`, `UNKNOWN`, and `NOT_REQUIRED`.

Typical gates are `local`, `main`, `staging`, `stagingE2E`, `production`, and `productionE2E`, but a feature may include additional named gates when its handoff defines them.

Examples:

```bash
npm run delivery:enter -- --feature WFM-ONB
npm run delivery:enter -- --domain PINORIA
npm run delivery:enter -- --worktree ../pino-team-os --feature PNR-WISH
npm run delivery:enter -- --feature TPP-ENR --init-checkpoint
```

`--offline` avoids remote reads and uses local `origin/main`; normal entry should prefer a fresh remote-main reconciliation.

## Drift Protocol v1

`npm run pino:resume -- --feature <featureCode>` is the standard continuation entry command. `delivery:enter` remains a compatibility alias.

The report classifies canonical-main movement as:

- `NONE / CONTINUE` — no incoming movement;
- `SAFE / CONTINUE_WITHOUT_SYNC` — unrelated movement; keep building without a forced sync;
- `CONTRACT / AGENT_RECONCILE` — relevant semantic movement; the agent reconciles and reruns the gate in the same work session;
- `DESTRUCTIVE / HUMAN_REVIEW` — protected collision, unresolved remote state, or unrelated Git histories.

Machine policy is stored in `.pino/agent-policy.json`, ownership in `.pino/domain-ownership.json`, and semantic contract versions in `.pino/contract-epochs.json`.

`npm run verify:drift-protocol` validates the protocol locally. Pull-request CI additionally checks that watched contract-path changes increment the corresponding contract epoch.
