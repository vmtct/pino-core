---
title: PINO Canonical Surface Inventory — 2026-08-25
status: NAVIGATION_SNAPSHOT
canonical_repo: pino-core
runtime_authority: false
production_authorization: false
---

# PINO Canonical Surface Inventory — 2026-08-25

## Purpose

This document is a cross-repository navigation snapshot for humans and AI agents working on PINO. It records where the current product surfaces, production code, prototypes, and important historical branches live so work can be resumed without treating a prototype or an old branch as canonical runtime authority.

This document does **not** approve a product decision, promote a feature to implementation readiness, authorize a merge, authorize production, or supersede an accepted Founder decision / ADR / approved feature contract.

When this snapshot conflicts with current approved authority, follow the repository precedence in `docs/architecture.md`:

1. Founder-approved constraints captured in the repository;
2. accepted ADRs unless superseded;
3. current architecture / principle documents;
4. executable source and tests;
5. historical or repo-local notes.

`main != production authorization` remains in force.

## Source-of-truth model

PINO currently has four different kinds of truth. Do not collapse them into one.

| Layer | What it is useful for | What it is not |
| --- | --- | --- |
| ChatGPT conversation history | Product rationale, UX discussions, rejected alternatives, Founder clarification, design iteration | Executable code or deployed runtime truth |
| Git remote | Source code, tests, migrations, approved repo docs, prototype history, reviewable change history | Proof of what Cloudflare is currently serving |
| Cloudflare runtime | Deployed Worker versions, traffic, service bindings, custom domains, Access configuration, environment bindings/secrets | Product rationale |
| D1 / R2 and other runtime stores | Canonical business state and asset bytes/metadata according to the owning domain | Source history or architectural intent |

Chat history is retrievable context, not a substitute for promoted repo authority. Important decisions should eventually be reconciled into the owning repository.

## Audited repository snapshot

Remote Git was inspected on 2026-08-25. Exact heads below are snapshot values and will naturally move after this document is written.

| Repository | Snapshot head / state | Current role |
| --- | --- | --- |
| `vmtct/pino-core` | `ed938cb4e7443ee51945b411fe3c21773feccee3` | Canonical domain/runtime layer and cross-repo governance |
| `vmtct/pino-team-os` | `572462c3cdb37d82911eef653c0d1a1c07d18dd3` | Internal TOS + BO application surface |
| `vmtct/pino-web` | `14c26091bc07706bcafcc509a27d5fcc14341651` | Public PINO House web + existing Member/Piner surface |
| `vmtct/toppi` | `5e9524655d3928557283b6145e2de337e4404374` | TOPPI public product after repository split |
| `vmtct/pino-afterwork` | `e320b4fd55a5575614295ab5fddea4587a4015cd` | Afterwork application scaffold / governance |
| `vmtct/pino-asset-publisher` | `457e6ad22cfe08a6de3d27a87bf83603f315108c` | Canonical asset publishing pipeline plus isolated web publisher |
| `vmtct/pinoria` | empty repository at audit time | Reserved candidate for future independent Pinoria client; **not canonical today** |

### Local working-copy caveat

The authorized remote-computer connector was offline during this audit. Therefore the claim “there are no uncommitted or unpushed local-only changes on any workstation” is **UNVERIFIED**. Remote Git is fully auditable; local-vs-origin cleanliness must be checked again when an authorized device is online.

Do not infer that every local checkout is clean solely from this document.

# Surface map

## 1. `pino-core` — canonical truth

**Role:** canonical business/domain/runtime layer. TypeScript Cloudflare Worker, modular monolith, one D1 database per environment.

**Current authority:** `main` plus Founder-approved docs / ADRs / approved feature contracts.

Core currently owns or contains canonical runtime foundations for identity, intake, delivery, catalog/syllabus, membership, access policy, booking, media, access control, workforce identity/runtime slices, learner/member authentication and day-of-learning transport.

Application surfaces may project and operate Core-owned truth but must not redefine its domain semantics for UI convenience.

### Parked infrastructure

The Codex control-plane / executor-runner work is no longer a production prerequisite. Issue `pino-core#61` was closed `not_planned` during the 2026-08-25 production reprioritization. Existing runner source remains historical infrastructure code until intentionally revisited.

**Operating rule:** use Codex as an optional implementation worker for large bounded coding packages, not as a mandatory production control plane.

---

## 2. TOS — staff operating surface

**Canonical application repo:** `vmtct/pino-team-os`.

**Canonical hostname:** `tos.pinohouse.art` when production ingress is intentionally attached.

**Product role:** mobile-first internal operating/self-service surface. Founder may also participate as a real operational staff member when the same canonical User ↔ StaffMember and authorization rules are satisfied; there is no Founder bypass.

**Main contains:**

- Core-backed Workforce cutover;
- TOS/BO reusable UI foundation;
- retired `team.pinohouse.art` removal;
- host/surface isolation foundations;
- current staff/founder operational application code.

### Pinoria Arrival production candidate

Open production-oriented work exists in:

- Core PR `vmtct/pino-core#62`, branch `feat/pinoria-arrival-v0`, head `25177b7fefa738e4f009dad73e93cd6a08930562`;
- Team OS PR `vmtct/pino-team-os#39`, branch `feat/pinoria-arrival-v0`, head `939cc6077247b3dca2c92e5b4d70058d4bfe101f`.

Both PRs were green at the audit checkpoint and remain **open / not merged / not production-authorized**.

The slice provides:

- private `TosLearningControlPlane` integration;
- mobile `/pinoria` Arrival Desk;
- canonical Visit Check-in / Check-out;
- reception `/pinoria-tv` presentation driven by canonical Visit state transitions;
- no Attendance fabrication from presence;
- no schema migration for the Arrival projection;
- source deploy separated from TOS/BO domain attachment in the Team OS branch.

This is the current shortest production path for Pinoria user-visible value.

---

## 3. BO — management / control-plane surface

**Canonical application repo:** `vmtct/pino-team-os`.

**Intended canonical hostname:** `bo.pinohouse.art`.

**Product role:** desktop-first management, configuration, Founder/Admin work. BO is a separate trust/audience boundary from TOS.

**Main already contains:**

- isolated Back Office foundation (`feat(bo): add isolated Back Office foundation`);
- operational read workspace;
- BO entitlement / private Core facade patterns;
- host isolation tests and shell foundations.

**Important:** source existence is not equivalent to production activation. BO Access app/audience, custom-domain ingress, DNS/route attachment and production release remain independently gated operations.

`team.pinohouse.art` is retired and must not be restored or redirected as an alias.

Policy Center canonical placement remains:

```text
BO
└─ System
   └─ Policies
```

Older Founder prototype routes may be UX evidence but do not define production BO routing or authorization.

---

## 4. Piner / Member Space

### Production ownership

**Current production application home:** `vmtct/pino-web`, consuming Core contracts as Core ownership expands.

Member Space already has historical implementation in `pino-web` (phone-authenticated Member Space, member lookup, booking, subscription / entitlement presentation). That code is legacy/evolutionary input, not permission to keep duplicate canonical business rules outside Core.

The production direction remains: move canonical auth/session/member/content/business authority to Core contracts while keeping the learner/parent-facing application surface in the appropriate public/member client unless a later approved repo split changes that decision.

### Latest UI prototype reference

The richest Piner Member Space UI prototype is preserved in `vmtct/pino-team-os` for local review.

Base prototype branch:

- `feat/piner-member-space-prototype`
- head at comparison checkpoint: `724bfbecf15f935c92d2ce2cfc8c3a91ac07aa57`
- diverged heavily from Team OS main; do **not** merge wholesale.

Latest superset branch:

- `feat/piner-content-cms`
- head `a9f9c09f94e20f952bada3e6d2a8273bf5b923cd`
- exactly 7 commits ahead of `feat/piner-member-space-prototype` at audit time;
- therefore preferred historical branch when recovering the final Piner prototype plus its later Founder CMS work.

Prototype path:

```text
app/piner-prototype/
```

The active prototype page identifies itself as **Piner Member Space — Local Prototype V23** and composes:

- `PinerPrototypeFreezePolish`;
- `PinerPracticeImmersive`;
- V23 premium polish;
- final UI polish;
- music-viewer freeze polish;
- practice focus/ratio polish.

The branch preserves the iteration history from early versions through V23. Older numbered variants are historical design evidence, not parallel products.

### Founder Piner Content CMS branch

`feat/piner-content-cms` also contains `/founder/content/piner` and documentation that correctly separates responsibilities:

- Team OS = Founder editing surface;
- Core = intended canonical content registry / release / audit authority;
- runtime Piner = read-only consumer of public Core content contracts;
- `/piner-prototype` = frozen/disposable UI reference, not production architecture.

Caution: that branch references Core content ADR/spec paths that are not present at the same paths on current `pino-core/main`. Treat those references as branch-era design history until reconciled against current Core governance before implementation.

### Canonical handling rule

Do not merge the large diverged Piner prototype branch into Team OS main. Extract approved UI components / interaction patterns into the actual production Piner surface, backed by current Core contracts.

---

## 5. Pinoria Ops / Studio

**Current code location:** primarily `vmtct/pino-team-os`, especially the prototype branch below.

**Current canonical runtime ownership:** not a standalone Pinoria repo. Staff operations belong in TOS where appropriate; canonical business state belongs in Core.

The repository `vmtct/pinoria` is currently empty and therefore cannot be treated as the source of truth for existing Pinoria implementation.

A future independent Pinoria client remains a valid architecture direction, but repository ownership must be explicitly approved and migrated rather than assumed because the empty repo exists.

---

## 6. Pinoria TV / learner presentation

### Latest full prototype

**Reference branch:** `vmtct/pino-team-os:prototype/pinoria-full-ui-v1`

**Head at audit time:** `9e4804b60275fa520d06033120a3715a0678bd75`

This branch was still receiving prototype updates on 2026-08-25 and is the richest current UX/code reference for Pinoria presentation.

It is highly diverged from Team OS main and must **not** be merged wholesale.

Important areas include:

```text
app/pinoria-controller/
app/founder/pinoria/
app/founder/pinoria/config/
app/founder/pinoria/shop/
app/pinoria-tv/
app/api/pinoria-prototype/
lib/pinoria-prototype/
```

The prototype includes substantial implementations/review surfaces for:

- Ambient House;
- Arrival / Chào đến;
- Quick Choice / choice transition;
- Departure / Chào về;
- Inventory;
- Shop;
- Energy Seed;
- Learning Spotlight;
- World Broadcast;
- World State Transition;
- social simulation;
- character composition/profiles;
- house movement/navmesh/depth/area editors;
- staff controller / Founder configuration;
- prototype relays and surface sessions.

### Prototype doctrine to preserve

The branch documentation explicitly marks itself as prototype review evidence, not canonical implementation authority.

Important decisions worth preserving during production extraction:

- presence commands are named **Check-in** and **Check-out**;
- child-facing presentation may use **Chào đến** / **Chào về**;
- staff TOS and reception TV are independent clients;
- presence truth commits independently from TV presentation;
- TV being offline must not roll back or block canonical presence;
- replay of presentation must never replay Attendance, rewards, inventory, companion state, choices or random outcomes;
- Reception TV should eventually have presentation-only authorization, not staff/business mutation authority.

The prototype in-memory `tv-relay` / controller relays are intentionally non-canonical and should not be promoted as production storage.

### Current production extraction strategy

Do not productionize all Pinoria at once.

Current vertical-slice sequence is:

```text
Arrival
→ Quick Choice
→ Session
→ Rewards
→ Companion
→ Ritual
→ Ambient House
```

Arrival v0 deliberately uses canonical Visit-state polling for Reception TV rather than introducing the full future TVEvent queue immediately. The richer TVEvent architecture can be added when presentation orchestration itself becomes the bottleneck.

---

## 7. Public PINO House web

**Canonical repo:** `vmtct/pino-web`.

**Role:** public PINO House web, Open Studio acquisition, existing Member Space/Piner entry and other public/customer-facing presentation that has not moved to a dedicated approved client.

Core owns canonical rules for capabilities already migrated there. `pino-web` may retain explicitly designated CMS/config sources for domains that remain outside Core, but it must not fork Core-owned rules.

TOPPI is no longer owned here; commit `14c26091bc07706bcafcc509a27d5fcc14341651` removed TOPPI after the dedicated repository split.

---

## 8. TOPPI

**Canonical repo:** `vmtct/toppi`.

**Snapshot head:** `5e9524655d3928557283b6145e2de337e4404374`.

TOPPI was split out of `pino-web` and is now independently developed/deployed. Historical TOPPI commits remaining in `pino-web` are migration history, not current ownership.

Production/runtime status must still be verified from Cloudflare rather than inferred from Git history.

---

## 9. Afterwork

**Repo:** `vmtct/pino-afterwork`.

**Snapshot head:** `e320b4fd55a5575614295ab5fddea4587a4015cd`.

The repo currently represents the separate Afterwork product/application stream and Core-governance direction. It is not on the current Pinoria Arrival production critical path.

---

## 10. Asset publishing / R2

**Repo:** `vmtct/pino-asset-publisher`.

**Snapshot head:** `457e6ad22cfe08a6de3d27a87bf83603f315108c`.

The repository contains the canonical Canva-oriented publisher plus a deliberately isolated web-asset publishing path and R2 storage contracts.

Remember the ownership split:

- Git defines publishing code/contracts and metadata rules;
- R2/object storage contains actual bytes;
- Core D1 owns canonical metadata only where the corresponding domain contract says so;
- a URL embedded in a prototype does not itself make the asset canonical.

# Prototype retirement / preservation policy

The current large prototype branches contain valuable design work and should be preserved, but preservation does not imply runtime ownership.

| Branch | Classification | Action |
| --- | --- | --- |
| `pino-team-os:feat/piner-member-space-prototype` | historical UI prototype | Preserve; superseded as recovery source by its strict superset `feat/piner-content-cms` |
| `pino-team-os:feat/piner-content-cms` | latest Piner prototype + branch-era Founder CMS | Preserve; extract selectively; reconcile stale Core references before reuse |
| `pino-team-os:prototype/pinoria-full-ui-v1` | latest rich Pinoria UX prototype | Preserve as primary UX/code reference; extract vertical slices; never wholesale-merge |
| `pino-core` Codex runner code/issues | parked infrastructure | Keep as history/backlog; not production prerequisite |
| retired `team.pinohouse.art` | retired hostname | Do not restore |
| `vmtct/pinoria` empty repo | reserved/proposed | Do not call canonical until an explicit split/cutover is approved |

# Current priority / next extraction

At this snapshot the recommended critical path is:

1. finish the bounded production gate for **Arrival v0** (`pino-core#62` then `pino-team-os#39`) only after explicit production approval;
2. verify actual Cloudflare Worker/binding/ingress state instead of inferring it from Git;
3. smoke read-only Arrival Desk + Reception TV before intentionally creating a real Visit test;
4. extract **Quick Choice** as the next vertical slice from `prototype/pinoria-full-ui-v1` rather than starting a broad Pinoria rewrite;
5. separately reconcile Piner V23 prototype against current Core member/auth/content contracts before productionizing Piner UI improvements;
6. keep BO expansion and Codex runner work off the product critical path unless a concrete product dependency emerges.

# Release / audit rules

Before any production release, re-check all of the following:

- exact Git candidate SHA(s);
- current CI/test result for those exact SHAs;
- Cloudflare deployed Worker/version/traffic state;
- service bindings and environment configuration;
- custom-domain / Access audience state;
- D1 migration state when schema changes are involved;
- ingress remains bounded to the explicitly approved surface;
- rollback path exists;
- post-release smoke verifies the user-visible slice.

Never infer production state only from branch names, merged PRs, Wrangler configuration, or historical deploy commits.

## Audit limitation recorded on 2026-08-25

Remote Git history and branches were audited directly. The workstation connector was offline, so uncommitted/unpushed local-only work could not be excluded. Re-run a local-vs-origin audit before deleting local checkouts or declaring remote Git a proven complete byte-for-byte archive of every workstation.
