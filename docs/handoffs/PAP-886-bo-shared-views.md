# PAP-886 Core — shared PUBLIC BO Table View persistence handoff

- Epic: PAP-879. UI Authority: PAP-885 i3 V2.3 (not available while i3 offline).
- Source: independent i5 worktree `D:\PINO\worktrees\pap886-public-views-core-20261022`; branch `dev/pap886-bo-public-views-core-20261022` from clean origin/main `a5b6c0d41458b10b7d34fc9b761cbcbc43241094`.
- This scope is **schema/API implementation only**, no live D1 apply, staging or production deployment.

## Implemented
- Migration `0139_bo_shared_public_views.sql`: shared definitions organized by a single PINO organization key and module; JSON config (no sensitive entity payload), version, stable order, actor/timestamps, standalone audit ledger. **No per-user/personal views**.
- `public-view-policy.ts`: registered module→allowedFields→domain read permission mapping, schema validation, filters/search limits, field allowlist; **fails closed on unregistered modules**. The current MVP registry covers `staff, training-library, training-register, audit, world, effects, web-cms`. Other 28 BO modules require explicit module mapping and real domain read permissions before becoming available. This is an intentional conservative admission limitation, not a completed 35/35 rollout.
- `public-view-service.ts`: D1-backed list/create/update/rename/delete/reorder. Each write uses Core version checks and audit; reorder is one conditional atomic UPDATE with shared version-set guard and audit.
- `team-bo-shared-views.ts` + router registration: `/v1/team/bo/views/:module` collection GET/POST, item PATCH/DELETE, `/:id/rename` PATCH, `/:module/reorder` PUT. Explicit local-password bearer authentication, BO surface, BO entry, domain read permission even on write and **separate** globally-scoped `bo.shared_view.manage` permission for mutations. Never use `team.bo.access` alone to authorize writes.
- New permission is registered in `permission-registry.ts`. **No default role grant automatically created:** provision Manager grants through existing governed role assignment before feature enable; Staff remain read-only.
- D1 integration tests in `test/bo-shared-public-views.test.ts` for CRUD, optimistic stale 409, atomic reorder, audit, module and field isolation.

## Security and product limitations — required FC1 reconciliation
1. This is an initial Core PR; **NOT production-ready without authenticated role transport integration tests**, actor-scoped & center-scoped domain grant tests, and the Team OS API adapter (PAP-887 #712/#713). Default read access requires a *matching global* domain permission; center-only grants are conservative-denied until a center-scope projection contract is designed, never silently widened.
2. Module field allowlist is manually registered and deliberately incomplete vs PAP-879 35 modules. Migrate remaining modules only with verified domain read permissions + schema keys. For sensitive modules (salary/payroll/audit) do not expose secrets in filter values/name or allow field names outside permitted set.
3. Team OS queue #713 handles only `update` intents; create/rename/delete/reorder transports and durable Core-generated UUID mapping still need integration. Team state schema should align to initial Core v1 `version>=1` and `position` fields.
4. API request bodies are bounded at 35KB, reject unsupported keys and cross-module target IDs. No generic entity write or ownership implied.
5. D1 migrations remain un-applied to any live database. Rollout requires separate train, complete migration/permission/rollback/verification approval. No staging/production deployment under this conversation.
6. Validate that Core's existing `AccessService.authorizeSurfaceEntry` gate is correct for each environment; no provisional header trust in Production. Observe Core audit event governance separately from dedicated public-view audit ledger as needed.

## Evidence and rollout
- D1 focused Vitest: `vitest run test/bo-shared-public-views.test.ts` — PASS 3/3 against freshly applied migrations on test D1.
- Migration portability: `node scripts/verify-migration-portability.mjs` — PASS (136 migrations).
- `wrangler types` local generation succeeded; worker-configuration.d.ts is generated/ignored, not committed.
- Full strict TypeScript and CI status recorded in Jira/PR checkpoint (not asserted from local D1 pass).
- FC1 remains sole merger, follows PAP-512, PAP-184 and PAP-507. Story stays In Progress until all CRUD transport + role tests and domain mapping/feature rollouts satisfy acceptance.
