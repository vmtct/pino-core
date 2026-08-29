# Pinoria Wish Engine v1 — baseline review

Status: **Draft tuning baseline — not a published economy contract**  
Date: 2026-08-29

## Implemented invariants

- RNG is server-authoritative through an injected `WishEntropy` port.
- Pity belongs to `learner + bannerFamilyId`, so it can carry across banner instances.
- A multi-pull is resolved sequentially against one evolving state.
- Mythic 50/50 loss sets `featuredGuarantee`; the next Mythic is featured.
- Every featured Mythic advances Original Bearer Resonance by exactly one step, from C0 through C6.
- C0–C2 use missing-piece protection, guaranteeing the three-piece signature set by C2 at the latest.
- Perfect Memory can grant every missing signature piece but never skips Resonance levels.
- Wearable duplicates unlock configured variants before converting to Echo.
- Featured hits beyond C6 convert to Mythic Echo.
- The engine is pure: no D1, API, TV, wallet, inventory persistence, or equipment mutation.
## Draft rules used for simulation

| Rule | Draft value |
| --- | ---: |
| Rare base rate | 18% |
| Rare hard pity | 5 |
| Mythic base rate | 2% |
| Mythic soft pity | starts at 12 |
| Mythic hard pity | 16 |
| Featured Mythic | 50% |
| Perfect Memory on featured hit | 15% |

Soft-pity Mythic rates are 8%, 16%, 30%, 55%, then 100% at pity positions 12–16.

The Aerin fixture contains 3 signature pieces, 5 evergreen Mythics, 6 Rare wearables, and 6 Common wearables. Lower-tier pool size is intentionally a placeholder, not a final catalog recommendation.

## 100,000-learner / 100-pull baseline

| Milestone | Reach rate | P50 | P90 |
| --- | ---: | ---: | ---: |
| C0 | 100% | 16 | 30 |
| Full 3-piece set | 100% | 51 | 73 |
| C2 | 100% | 58 | 75 |
| C6 | 5.78% | 94* | 99* |

`*` Percentiles are among learners who reached C6 inside the 100-pull horizon.
Observed rates:

- Mythic: 7.42% of pulls.
- Hard pity: 18.73% of Mythic hits.
- Featured: 65.25% of Mythic hits after 50/50 + guarantee are combined.
- Perfect Memory: 15.00% of featured hits.
- Guaranteed featured hits: 46.41% of all featured hits.

## Short-horizon reach rates

| Horizon | C0 | Full set | C2 | C6 |
| --- | ---: | ---: | ---: | ---: |
| 20 pulls | 60.27% | 10.20% | 0.23% | 0% |
| 30 pulls | 93.36% | 19.34% | 2.40% | 0% |
| 40 pulls | 100% | 29.76% | 10.81% | 0% |

## Tuning finding

The current Mythic curve is usable as a baseline, but it must not be frozen until Energy Seed earn-rate per seasonal arc is known. At 20–30 earned pulls per arc, most learners can encounter the Original Bearer, but most will not finish the signature set in the first run.

The placeholder lower-tier catalog is too small for a 100-pull horizon: Common duplicates convert to Echo about 56 times per learner on average. This is a catalog/duplicate-experience problem, not a reason to distort Mythic pity. Expand variants/pool depth or make Echo itself an interesting collection outcome before launch.
## Next implementation gate

Before persistence/API work, product must choose the expected Energy Seed earn horizon for an 8–10 week banner and whether first-run full-set completion should be common or intentionally rerun-driven. Once that target is explicit, tune only `WishRules` and catalog depth, rerun the same seeded simulation, then freeze `WishRulesV1`.

Persistence remains the next engineering slice after tuning: immutable WishDraw, learner+family pity, Resonance, earned-only Seed ledger, wardrobe grants, idempotency, and transactional outbox. No TV reveal should own or recompute RNG.
