# Cross-app staging fixture

Synthetic, deterministic fixture for Toppi ↔ PINO staging E2E.

Hard safety boundary: the operator is hard-coded to `pino-core-staging`; it has no production database option.

Seed with:

```text
npm run ops:staging:cross-app-fixtures -- --apply
```

The fixture owns only PINO canonical rows: ParentUser, one synthetic PHONE contact, StudentProfile, GuardianRelationship, active PianoHouse subscription, a published staging repertoire item, active progress, and three ordered milestone achievements.

`ParentMemberStagingFixtureControlPlane` is a private staging-only RPC seam for this exact synthetic Parent. It materializes a synthetic Access actor, requires canonical BO entitlement plus GLOBAL `identity.parent_pin.manage`, then resets the credential through `ParentPinService`. It fails closed outside `APP_ENV=staging` or for any other Parent ID.

The RPC returns a one-time temporary PIN only to the bound staging caller. The PIN must not be logged, persisted by fixture scripts, committed to Git, or placed in audit payloads. Browser E2E must immediately consume it through the public PHONE+PIN login/change contract.

It deliberately does not synthesize House Membership because that requires canonical attendance provenance. Toppi identities and mappings are seeded by the Toppi repository, not by Core.

Expected projection: `Always With Me · Staging`, 3/10 milestones.
