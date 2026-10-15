# PINO Local — Slice Monitor

A mobile-first, read-only engineering dashboard for canonical PINO feature-slice development evidence.

## Run

```bash
npm run pino:monitor
```

Default URL: `http://127.0.0.1:3010`.

To review from a phone on the same trusted local network, explicitly opt into LAN binding:

```bash
npm run pino:monitor -- --lan
```

The process prints available LAN URLs. Do not use `--lan` on an untrusted network: the page contains repository, branch, PR, care, and delivery metadata.

Use cached/local evidence only when GitHub CLI access is unavailable:

```bash
npm run pino:monitor -- --offline
```

## Evidence model

The monitor keeps these concepts separate:

- canonical Feature Registry readiness and implementation state;
- legacy PLT-CARE coordination telemetry (facts-only);
- delivery checkpoint / next-gate evidence;
- current PR and exact-head CI evidence when GitHub CLI access is available;
- release safety profile (A/B/C), staging requirement, and conservatively proven/missing release evidence; the profile is factual telemetry and never Production authority.

PR state, mergeability, or green CI never upgrades implementation, merge, staging, or production authority. Legacy PLT-ENTRY/CARE fields are facts-only telemetry; Jira Job + Directives own migrated execution authority, while PAP-185 and release-specific physical gates protect Production.

Packet delivery is rendered as `Feature -> F phase -> Packet -> PR`. The phase is derived only from an explicit canonical packet code such as `PSP-PIANO/F1-CORE`; packets without an explicit `F<n>` segment remain unphased rather than being inferred. Phase supersession/extension is not guessed by the monitor.

The main view is a Notion-style scan table. Readiness and implementation are intentionally separate columns, and the in-page Glossary uses the canonical readiness meanings from `docs/feature-governance.md`. Each row can expand into canonical use-case and delivery evidence without mutating any source.

## Local-only boundary

This tool:

- starts a local Node HTTP server only;
- performs read-only local file and GitHub CLI reads;
- creates no D1 data and performs no Cloudflare operation;
- has no merge, deploy, claim, heartbeat, release, or mutation control;
- defaults to loopback binding;
- caches aggregation for 15 seconds while the UI refreshes visible evidence every 20 seconds.
