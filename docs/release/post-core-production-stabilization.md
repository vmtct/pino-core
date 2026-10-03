# Post-Core Production stabilization plan

Status: PREPARED, NOT LIVE-WIRED
Baseline: Core Production PASS on `5e9511acb03fe2f4b4a2ce5645b7022e521115fc` via run `37125451076` on 2026-10-03.

## Stabilization freeze

Until Team Production reaches terminal PASS, preserve the proven release pipeline. Do not add new release-governance invariants, state-machine redesign, ledger-v2 work, broad verifier refactors, or live wiring of the prepared preflight/parser/request-generator changes.

Allowed before Team PASS: directly observed release-blocker fixes, safety-critical invariant repair, regression tests, and isolated prep with no live wiring. The canonical RC continuity target carries the same freeze so the rule applies operationally, not only in this document.

## Immediate safe work

1. Keep a production-path regression pack for the defects exercised during the Core incident.
2. Preserve the exact historical #1391 PASS receipt shape as a fixture so escaped-newline compatibility cannot regress.
3. Provide a typed, deterministic Core production request generator that emits the exact canonical issue title and body, but do not wire it into RC/Production before Team PASS.
4. Inventory extraction work for exact preflight parity and parser consolidation without changing the live workflow.

## Exact preflight parity — preparation only

Do not build a second verifier that merely resembles Production. The future preflight must execute the same extracted code path used by Production for immutable receipt attestation, migration authority/freshness revalidation, request validation, candidate compatibility and pre-promotion safety checks.

The extraction boundary should move deterministic verification out of YAML/bash into importable modules. Production and preflight then call the same functions with different mutation permissions. Until that extraction exists, the regression pack is the guard; no pseudo-parity gate should be activated.

## Parser/authority extraction inventory

Current live workflow still owns orchestration-level parsing in several places:

- predecessor PASS discovery and workflow-run extraction before shared immutable attestation;
- migration receipt `workflowId`/`runId` extraction during bounded freshness recheck;
- repeated exact release-title checks at trigger, request validation and promotion boundaries;
- issue-body field validation in workflow shell.

Target state after Team PASS: one typed request builder, one receipt parser/attestor, one migration authority verifier, and YAML limited to orchestration plus mutation calls.

## Prepared activation order after Team Production PASS

1. Wire the typed release request generator so RC can no longer hand-compose title/body.
2. Extract Production verifier logic and activate exact preflight parity using the same executable modules.
3. Remove duplicate shell parsing after parity is proven.
4. Run at least one additional Production release through the simplified path and measure first-pass behavior.
5. Only then consider broader state-machine simplification.

## Explicitly deferred

- migration ledger v2;
- broad YAML-to-module refactor before Team PASS;
- new release invariants unrelated to an observed safety defect;
- state-machine redesign;
- throughput optimizations that trade correctness for speed.

## Success metrics

Track first-pass Production success rate, control-plane defects per release, post-merge-CI-to-terminal-Production time, and the count of executable implementations for each release invariant. The next stabilization milestone is zero new deterministic control-plane defects across Team Production and the following Production release.
