# Feature Delivery Checkpoints

This directory stores optional, version-controlled delivery checkpoints for governed PINO features.

A checkpoint is durable handoff memory for coding sessions. It is **evidence**, not implementation or deployment authority.

Rules:

- filename: `<featureId>.json`;
- `featureCode`, `featureId`, and `domain` must match the Core feature registry;
- missing evidence means `UNKNOWN`, never PASS;
- a recorded PASS becomes stale when its source SHA/artifact or required dependency changes;
- `npm run delivery:enter` is a compatibility inspector that reconciles checkpoint Git assumptions with current repository state; it does not grant or block Jira-authorized implementation or review;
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

`--offline` avoids remote reads and uses local `origin/main`; when a decision depends on current-main freshness, inspect fresh remote-main truth before acting. The inspector itself is not an admission gate.

## Drift Protocol v1

`npm run pino:resume -- --feature <featureCode>` and `delivery:enter` are compatibility inspection commands for checkpoint/drift telemetry. They never grant, deny, or expand Jira Job + Directive authority, and migrated work does not require either command before material action.

The report classifies canonical-main movement as:

- `NONE / CONTINUE` — no incoming movement;
- `SAFE / CONTINUE_WITHOUT_SYNC` — unrelated movement; no forced sync fact is indicated;
- `CONTRACT / AGENT_RECONCILE` — relevant semantic movement exists; the mechanic reconciles the live facts under the current Jira Job + applicable Directives and may rerun the inspector only to confirm updated facts;
- `DESTRUCTIVE / HUMAN_REVIEW` — protected collision, unresolved remote state, or unrelated Git histories; stop or escalate only as required by the applicable Directive/safety boundary.

These classifications are factual attention signals, not a second workflow authority or continuation gate.

Machine policy is stored in `.pino/agent-policy.json`, ownership in `.pino/domain-ownership.json`, and semantic contract versions in `.pino/contract-epochs.json`.

`npm run verify:drift-protocol` validates the protocol locally. Pull-request CI additionally checks that watched contract-path changes increment the corresponding contract epoch.
