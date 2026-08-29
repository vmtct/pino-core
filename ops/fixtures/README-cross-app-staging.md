# Cross-app staging fixture

Synthetic, deterministic fixture for Toppi ↔ PINO staging E2E.

Hard safety boundary: the operator is hard-coded to `pino-core-staging`; it has no production database option.

Seed with:

```text
npm run ops:staging:cross-app-fixtures -- --apply
```

The fixture owns only PINO canonical rows: ParentUser, StudentProfile, GuardianRelationship, active PianoHouse subscription, a published staging repertoire item, active progress, and three ordered milestone achievements.

It deliberately does not synthesize House Membership because that requires canonical attendance provenance. Toppi identities and mappings are seeded by the Toppi repository, not by Core.

Expected projection: `Always With Me · Staging`, 3/10 milestones.
