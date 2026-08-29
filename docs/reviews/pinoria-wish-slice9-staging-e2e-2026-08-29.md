# Pinoria Wish Slice 9 — Staging E2E Evidence

Date: 2026-08-29
Scope: non-production only
Status: PASS

## Runtime under test

- Core Worker: `pino-core-pinoria-wish-staging`
- Dedicated D1: `pino-core-pinoria-wish-staging`
- Schema head: `0049_pinoria_wish_tv_reveal.sql`
- Fixture: active Staff PIN, active learner with open Visit, 20 Energy Seeds, active `Dư Âm của Aerin` banner.
- Temporary browser harness was deleted after evidence capture.

## Browser E2E

- Staff PIN login succeeded against the real staging control plane.
- `Gieo ×1` committed draw `01a04c7c-280e-7cc7-ad20-a306d4e577f1`.
- TV claimed reveal `01a04c7c-280e-7752-9c1b-0146f3953848`, matching that draw with exactly 1 pull.
- `Gieo ×5` committed draw `01a04c7d-37a5-7a86-917d-c0cf01ef9835`.
- TV claimed reveal `01a04c7d-37a5-7c9d-ab47-163fde8ecf25`, matching that draw with exactly 5 pulls.
- Reclaim before completion returned the same second reveal ID; no reroll/recompute occurred.

## Post-state evidence

- Exactly two Wish draws exist: pull counts `1` and `5`; Seed spent `1` and `5`.
- Energy Seed balance moved `20 → 14`; wallet version moved to 3.
- Both reveal outbox rows have `published_at` and `completed_at`.
- `active_reveals = 0` after completion.
- Persisted reveal envelopes match their own `revealId`, Core `drawId`, Center, and pull count.

## Reconciliation evidence

The original Wish branch was reconciled onto `pino-core/main` at `ef30cfe` by replaying its five feature commits onto a fresh branch. The migration-head verification contract was advanced from 0045 to 0049.

Validation on the reconciled candidate:

- focused Wish tests: 29/29 PASS;
- TypeScript / Wrangler typecheck: PASS;
- migration portability: 49 migrations PASS;
- greenfield upgrade verification through 0049: PASS;
- complete `npm run verify`: 87 test files / 660 tests PASS.

Production was not deployed, migrated, configured, or written during Slice 9.
