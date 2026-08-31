# PINO Local Development Architecture

## Intent

Provide one stable local development system for the PINO platform while keeping product surfaces, business authority, environments, code drafts, and implementation readiness conceptually separate.

This architecture is designed for a Founder/Product Manager workflow where business behavior is discussed and reviewed before implementation is promoted toward production.

## Platform and application roles

### Platform

`pino-core` owns canonical domain identity, business rules, state, contracts, architecture documentation, feature governance, and accepted ADRs for capabilities migrated into Core.

### Application surfaces

- `pino-web` — public discovery, acquisition, Open Studio, membership, parent-facing funnel. Production surface: `pinohouse.art`.
- `pino-team-os` — Founder, Manager, Teacher, PA/TA, Reception, operational workflows. Internal production surface.
- `piner` — future learner LMS/journey surface at `piner.pinohouse.art`.
- `afterwork` — future adult restorative creative experience centered on Piano and visual art.
- `pinoria` — future digital world/IP surface for regions, guardians, themes, artifacts, story, campaigns, and related metaverse experiences.

The future applications are architectural reservations only until their repositories are intentionally created.

## Business authority

Application surfaces do not become separate owners of shared business truth simply because they present it.

When one behavior matters across surfaces, define its canonical rule/spec in Core before duplicating logic in applications.

For material features, `docs/features/feature-registry.json` is the machine-readable delivery index and the referenced Markdown spec remains semantic authority.

## Code draft versus environment

A Git branch/worktree is a code draft. It is not an environment.

Founder-facing lifecycle:

```text
IDEA
→ PROPOSED SPEC
→ LOCAL PREVIEW / PROTOTYPE when useful
→ FOUNDER REVIEW
→ APPROVED SPEC
→ READY_FOR_IMPLEMENTATION HANDOFF
→ LOCAL IMPLEMENTATION
→ LOCAL INTEGRATED
→ INDEPENDENT SPEC/CODE/TEST AUDIT
→ STAGING when useful
→ PROD READY
→ LIVE
```

Environment meanings:

- `LOCAL PREVIEW` — local UI/product review; may use mock data.
- `LOCAL INTEGRATED` — app connected to local Core/local data infrastructure.
- `PREVIEW` — optional internet-hosted review of a draft; not automatically integrated or production-like.
- `STAGING` — production-like non-production validation environment.
- `LIVE` — production.

A readiness state is not an environment. For example, `READY_FOR_IMPLEMENTATION` means implementation authority exists; it does not mean the feature is already locally integrated or safe for production.

## Canonical local filesystem facade

Current PINO Local facade:

```text
C:\PINO\
├── repos\
│   ├── pino-core\
│   ├── pino-web\
│   ├── pino-team-os\
│   ├── piner\          future
│   ├── afterwork\      future
│   └── pinoria\        future
├── tools\
└── .local\
    ├── logs\
    ├── state\
    └── workspaces\
```

The launcher may use isolated Git worktrees under `.local\workspaces`. The Founder should not need to switch the primary repository checkout merely to review another draft.

## Fixed local port contract

```text
8787  pino-core
3000  pino-web
3001  pino-team-os
3002  piner       reserved
3003  afterwork   reserved
3004  pinoria     reserved
```

Applications should not silently take another application's assigned local port.

## Local launcher doctrine

The Founder should not need to manage normal branch/worktree mechanics manually.

`PINO Local` may:

- show application/draft choices in product language;
- inspect repository state;
- create/reuse an isolated worktree for a known draft;
- install dependencies when an isolated workspace has none;
- start local processes on assigned ports;
- open the relevant local URL;
- record launcher-owned process IDs and logs;
- associate a founder-review draft with a canonical Core `featureId` through config;
- resolve/display governance state from the local Core feature registry.

It must not automatically:

- approve a feature spec;
- turn prototype code into canonical architecture;
- invent business decisions;
- reset local changes;
- stash local changes;
- force checkout;
- force-push;
- merge;
- delete repositories;
- deploy production.

If local code is dirty, the launcher preserves it and surfaces that fact.

## Feature-aware local drafts

A material founder-review draft should declare `featureId` in `tools/pino-local/pino-local.config.json`.

PINO Local/CI resolve that ID against `docs/features/feature-registry.json` so a local prototype can carry product-governance context without becoming authority itself.

Examples:

```text
Workforce Draft
featureId = workforce-scheduling
registry = PROPOSAL_ONLY
meaning  = prototype/review only

Policy Center
featureId = policy-center
registry = READY_WITH_PREREQUISITES
meaning  = Founder UX may be reviewed; protected runtime remains blocked by named prerequisites
```

A non-feature tooling preview may use `governanceExemptReason`. A legacy product prototype may remain temporarily unregistered only with an explicit exemption explaining that it cannot become canonical implementation authority until a Core feature is registered.

CI verifies known `featureId` references and rejects governed drafts pointing at unknown features.

## Worktree concept

When multiple drafts of one application need to coexist, the tooling may use Git worktrees under `.local/workspaces`.

Founder mental model:

```text
Team OS Stable
Team OS — Workforce Draft
Team OS — Policy Center Draft
```

Implementation detail:

```text
one repository history
+ isolated working folders per draft
```

The Founder does not need to switch the primary repository folder between those drafts.

## Promotion contract

For material business features:

```text
Founder + GPT discussion
        ↓
PROPOSED Core feature spec + registry entry
        ↓
F1-F7 Platform Foundations review
        ↓
local UI prototype when useful
        ↓
Founder review
        ↓
APPROVED Core feature spec
        ↓
technical readiness
        ↓
READY_FOR_IMPLEMENTATION handoff
        ↓
implementation in owning repo(s)
        ↓
local integrated tests/build
        ↓
independent spec ↔ code/migrations ↔ tests review
        ↓
staging when risk/integration warrants it
        ↓
PROD READY
        ↓
explicit production deployment
        ↓
production verification
```

Prototype UI must not become implementation authority by accident. Product decisions discovered through a prototype must be reflected back into the approved specification before canonical runtime implementation.

## Future application creation

Do not create empty repositories simply to satisfy this architecture document. Create `piner`, `afterwork`, and `pinoria` repositories only when implementation starts and their first application responsibilities are sufficiently understood.

Their reserved local ports and conceptual roles exist now so the local platform does not require redesign when they are introduced.
