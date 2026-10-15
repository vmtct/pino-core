# Independent PRE-MAIN INDIE Audit

Status: canonical operational implementation guide subordinate to the live Jira Job and review Directives.

## Canonical rule

PRE-MAIN review has exactly two valid dispositions:

- `INDIE_REQUIRED` — execute exactly **one** fresh independent INDIE audit round against the immutable exact-head candidate.
- `INDIE_WAIVED` — execute no INDIE round because current governance explicitly classifies the change as review-exempt and records the exemption reason.

There are no PRE-MAIN pass kinds, no CONTRACT/ADVERSARIAL/UNGUIDED review taxonomy, and no risk tier that multiplies the number of review rounds. Historical terminology using those names is non-operative for current PRE-MAIN authority.

The PRE-MAIN runner is **not waiver authority**. It only executes or ingests the one INDIE result when `INDIE_REQUIRED` applies. A waiver must be established by the current host/governance contract before the runner is invoked, and the Merge/Integration gate must consume that durable waiver evidence directly.

## When INDIE may be waived

Only the live Jira Job and applicable review Directive may establish a review waiver. Work validly classified `NON_MATERIAL_APP_LOCAL` may be `INDIE_WAIVED` only when that live authority explicitly records the concrete `Exemption-Reason`. That class covers genuinely presentation-only, developer tooling, diagnostics, documentation, or an implementation correction that does not change Core-owned business semantics, authority, trust, persistence, lifecycle, or policy. “May” is not automatic waiver. Ambiguous or mixed changes default to `INDIE_REQUIRED`.

A waiver never bypasses exact candidate identity, applicable CI, dependency, mergeability, CAS/exact-head merge safety, release, Production, migration, permission, or Founder-only gates.

## One INDIE round

The single INDIE reviewer must be fresh and independent from the implementation authoring context. Independence means fresh reviewer context/role over immutable evidence with no implementation mutation authority. It does not inherently require a human or a different model vendor.

The reviewer performs one holistic audit that combines the concerns formerly spread across multiple named passes:

- approved spec/handoff and non-goals versus actual code, migrations/config and tests;
- authorization, authentication and trust boundaries;
- lifecycle/time/state-machine behavior;
- persistence, idempotency, concurrency and transaction guarantees;
- migration ordering and destructive/fail-open behavior;
- audit/provenance and privacy boundaries;
- policy/invariant/config separation;
- error/observability behavior;
- load-bearing failure paths;
- any additional P0/P1 correctness or security issue a skeptical senior reviewer can identify.

Green CI does not replace INDIE. INDIE does not replace CI.

## Result contract V3

The automated result schema is `scripts/contracts/pre-main-audit-result-v3.schema.json` with schema id `PINO_PRE_MAIN_AUDIT_RESULT_V3`.

One result binds:

- candidate SHA;
- target-main SHA;
- merge-base SHA;
- verdict `PASS|HOLD`;
- P0/P1 counts;
- typed findings and proof;
- short summary.

There is intentionally no `passKind` and no PRE-MAIN audit `risk` field.

`PASS` requires P0=0 and P1=0. Any unresolved P0 or P1 is `HOLD` and blocks merge. P2/lower handling remains subject to separate governance.

A confirmed blocking HOLD is candidate-monotonic: the accepted HOLD is durably anchored to the candidate SHA. Remediation requires a new candidate SHA and a fresh single INDIE audit. New `PINO_PRE_MAIN_HOLD_V2` anchors carry a required candidate-stable digest that is verified on ingestion; the separate origin-context digest is provenance only so main/authority context movement cannot erase an accepted HOLD. Legacy V1 anchors are never ingested as V3 audit results because their original full audit-context digest cannot be authenticated after context movement. A trusted V1 failure status already attached to the exact candidate commit is instead a fail-closed legacy blocker: the candidate must move to a new SHA before V3 PRE-MAIN can run. This preserves candidate-monotonic HOLD safety without treating unverifiable V1 provenance as fresh review evidence.

## Automated reviewer

The canonical requirement is provider-neutral. The current automated adapter is Codex CLI through the canonical reviewer launcher. The reviewer process is read-only and may not implement, fix findings, restack, merge, deploy, or perform release work.

For an authoritative run the orchestrator remains pinned to canonical Core authority, the candidate must be pushed, an exact open PR must target canonical `main`, exact-head CI must be green, and candidate/main/authority evidence must remain fresh before and after review. PRE-MAIN binds direct Git/PR/CI facts and material current-main path overlap; PLT-ENTRY and PLT-CARE are not semantic review authorities.

Typical invocation:

```bash
npm run audit:pre-main -- \
  --feature <FEATURE_CODE> \
  --worktree /path/to/candidate \
  --json
```

## Fresh-review fallback

Automated reviewer unavailability is a transport limitation, not permission to weaken the INDIE gate.

Use `--reviewer manual` (or compatibility alias `--manual`) to generate one fresh INDIE prompt. Give that prompt to one fresh ChatGPT conversation or independent human/agent reviewer.

When GitHub transport metadata is available, the fresh reviewer posts the complete review as a top-level PR Conversation comment beginning with:

```text
PINO_PRE_MAIN_AUDIT_V1
```

Before ingestion, bind the external reviewer with:

```text
--manual-reviewer <GitHub-login>
```

The reviewer login must differ from the PR author and every candidate commit author, all candidate authors must resolve, and the reviewer account must have trusted repository association. The runner accepts only exact-context evidence matching repository, feature, candidate SHA, target-main SHA, merge-base, Core authority SHA, patch-id and exact candidate-facts fingerprint.

Use `--from-pr-comments` for one-shot ingestion or `--poll-pr-comments <seconds>` for bounded polling after a real external reviewer has been started.

## Local manual result transport

For diagnosis only, one file may be supplied as:

```text
--manual-result /path/to/result.txt
```

The old `PASS_KIND=/path` syntax is retired. File-only transport is unauthenticated and therefore cannot produce a merge-authoritative PASS. It may preserve external evidence for diagnosis.

## Manual result shape

The final two non-empty lines of a manual review are:

```text
MANUAL_AUDIT_CONTEXT_JSON: {...exact immutable context...}
AUDIT_RESULT_JSON: {"verdict":"PASS|HOLD","p0":0,"p1":0,"summary":"short summary"}
```

The context contains no pass kind or review risk tier.

## Findings are hypotheses until verified

An INDIE P0/P1 finding is a candidate finding, not automatic truth. The implementation session should confirm or disprove it with the smallest deterministic evidence available: focused regression, scratch reproduction, request/response simulation, concurrency/state transition proof, or exact source + canonical-contract proof.

If a P0/P1 finding is confirmed, fix it and produce a new candidate SHA. If disproved, persist the disproof and run a fresh single INDIE audit. An already anchored blocking HOLD on the old SHA is never cleared by editing comments or rerunning the reviewer on the same SHA.

## Current runner options

```text
--project <Project-Code>          optional legacy planning metadata; never semantic authority
--evidence <file>                separate untrusted reproduction/disproof evidence
--plan                           resolve candidate/authority without launching review
--report <file>                  persist machine-readable envelope outside protected worktrees
--reviewer auto|codex|manual     select reviewer transport
--codex-version <version>        pin automated adapter version
--model <model>                  pin automated reviewer model
--manual-reviewer <GitHub-login> bind one independent PR-comment reviewer
--manual-result <file>           diagnostic file-only evidence; non-authoritative
--from-pr-comments               ingest exact-context PR-comment result once
--poll-pr-comments <seconds>     bounded polling after reviewer process is actually in motion
```

`--risk` is retired. PRE-MAIN review count is never derived from changed-path risk.

## Verdict semantics

Authoritative `PASS` requires:

- exactly one parseable exact-context INDIE result when `INDIE_REQUIRED` applies;
- no unresolved P0/P1;
- canonical authority paths exist at the exact authority SHA;
- exact candidate Git facts are bound and no material current-main path overlap is present;
- candidate equivalence/tamper proof remains valid;
- target worktree remains clean at the candidate SHA;
- remote candidate branch remains that SHA;
- exact PR still targets canonical `main` at the audited main SHA;
- exact-head CI remains green;
- Core audit authority and reviewer instruction mirror remain unchanged.

The audit never grants merge or Production authority by itself.
