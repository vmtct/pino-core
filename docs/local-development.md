# PINO Local Development Architecture

## Intent

Provide one stable local development system for the PINO platform while keeping product surfaces, business authority, environments, and code drafts conceptually separate.

This architecture is designed for a Founder/Product Manager workflow where business behavior is discussed and reviewed before implementation is promoted toward production.

## Platform and application roles

### Platform

`pino-core` owns canonical domain identity, business rules, state, contracts, architecture documentation, and accepted ADRs for capabilities migrated into Core.

### Application surfaces

- `pino-web` — public discovery, acquisition, Open Studio, membership, parent-facing funnel. Production surface: `pinohouse.art`.
- `pino-team-os` — Founder, Manager, Teacher, PA/TA, Reception, operational workflows. Internal production surface.
- `piner` — future learner LMS/journey surface at `piner.pinohouse.art`.
- `afterwork` — future adult restorative creative experience centered on Piano and visual art.
- `pinoria` — future digital world/IP surface for regions, guardians, themes, artifacts, story, campaigns, and related metaverse experiences.

The future applications are architectural reservations only until their repositories are intentionally created.

## Product questions by surface

- PINO Web: How does a family discover and enter PINO?
- Team OS: How does PINO operate today?
- Piner: Where is the learner in their journey, and what can they practice or collect next?
- Afterwork: How does an adult use creative time for restoration and personal experience?
- Pinoria: What is the PINO world, and how are its IP, guardians, artifacts, themes, and stories experienced?

## Business authority

Application surfaces do not become separate owners of shared business truth simply because they present it.

When one behavior matters across surfaces, define its canonical rule/spec in Core before duplicating logic in applications.

Example:

```text
Student Progress
        ↓
pino-core canonical behavior
   /        |        \
Team OS    Piner    Pinoria
operate    display   world projection
```

## Code draft versus environment

A Git branch/worktree is a code draft. It is not an environment.

Founder-facing lifecycle:

```text
IDEA
→ DRAFT / LOCAL PREVIEW
→ APPROVED
→ LOCAL INTEGRATED
→ STAGING when useful
→ LIVE
```

Environment meanings:

- `LOCAL PREVIEW` — local UI/product review; may use mock data.
- `LOCAL INTEGRATED` — app connected to local Core/local data infrastructure.
- `PREVIEW` — optional internet-hosted review of a draft; not automatically integrated or production-like.
- `STAGING` — production-like non-production validation environment.
- `LIVE` — production.

## Local filesystem facade

Canonical local facade:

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

The filesystem facade deliberately does **not** encode the architectural distinction between platform and application. Product/domain ownership remains defined by Core documentation and repository working contracts. Keeping all repositories beneath `C:\PINO\repos` gives humans and coding agents one predictable place to inspect PINO code without weakening architectural boundaries.

PINO Local Platform v1 may implement these paths as Windows directory junctions to existing physical repository folders. This creates stable developer paths without forcing repository moves.

Migration from the earlier `C:\PINO\apps` + `C:\PINO\platform` facade is alias-only: create `C:\PINO\repos\...` first, preserve all physical repositories, then remove only legacy junctions that resolve to the same verified source. Real folders and unexpected links must never be deleted automatically.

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
- create an isolated worktree for a known draft;
- install dependencies when an isolated workspace has none;
- start local processes on assigned ports;
- open the relevant local URL;
- record launcher-owned process IDs and logs.

It must not automatically:

- reset local changes;
- stash local changes;
- force checkout;
- force-push;
- merge;
- move physical repositories;
- delete real repository folders;
- deploy production.

If local code is dirty, the launcher preserves it and surfaces that fact.

## Current registered founder drafts

### Founder Docs

- surface: `pino-team-os`
- branch: `feat/founder-docs-local-preview`
- route: `/founder/docs`
- founder state: `LOCAL PREVIEW`

### Workforce

- surface: `pino-team-os`
- branch: `feat/workforce-scheduling-prototype`
- route: `/founder/workforce`
- founder state: `PROTOTYPE / MOCK DATA`

### Access Control

- surface: `pino-team-os`
- branch: `feat/access-control-prototype-v2`
- route: `/founder/access`
- founder state: `PROTOTYPE / MOCK DATA`
- companion Core proposal: `feat/tos-access-control-foundation-v2`

### Pinoria Prototype

- surface: `pino-team-os`
- branch: `prototype/pinoria-full-ui-v1`
- route: `/founder/pinoria`
- port: `3001`
- founder state: `LOCAL PREVIEW / MOCK DATA`
- purpose: review the full Pinoria TOS/TV product surface before canonical technical handoff and runtime integration.

These are local drafts, not production behavior.

## Worktree concept

When multiple drafts of one application need to coexist, the tooling may use Git worktrees under `.local/workspaces`.

Founder mental model:

```text
Team OS Stable
Team OS — Workforce Draft
Team OS — Access Control Draft
Team OS — Pinoria Prototype
Team OS — D1 Draft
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
PROPOSED Core feature spec
        ↓
local UI prototype when useful
        ↓
Founder review
        ↓
APPROVED Core feature spec
        ↓
implementation in owning repo(s)
        ↓
local integrated tests/build
        ↓
independent review against approved spec
        ↓
staging when risk/integration warrants it
        ↓
merge and production deployment
        ↓
production verification
```

Prototype UI must not become implementation authority by accident. Product decisions discovered through a prototype must be reflected back into the approved specification before canonical backend implementation.

## Future application creation

Do not create empty repositories simply to satisfy this architecture document. Create `piner`, `afterwork`, and `pinoria` repositories only when implementation starts and their first application responsibilities are sufficiently understood.

Their reserved local ports and conceptual roles exist now so the local platform does not require redesign when they are introduced.
