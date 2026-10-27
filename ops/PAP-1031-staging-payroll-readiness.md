# PAP-1031 Payroll staging permission admission

## Verified 2026-10-27 (read-only)
- Staging D1 `pino-core-staging` has 138 migrations, required Payroll financial tables/triggers, FK violations = 0.
- Staging contains 3 periods, 25 timekeeping rows, 15 active PTE Staff, **zero** compensation rate entries, settlement rows and adjustment rows.
- Source permission registry has 138 definitions vs 115 staged identities. There are 23 unmaterialized identities: **12 Payroll** and 11 unrelated. No Payroll grants.
- Source `Payroll*Service`, `DailySalaryResolver`, `StaffIncomeService` and transport already exist. Zero staged records does not prove authenticated end-to-end operation.

## Admission
An issue with exact title `[GPT] Payroll staging permission registry reconcile` opened by `vmtct` contains:
`CORE_SHA: <40-character-current-main>`
`CONFIRM: RECONCILE_PAYROLL_PERMISSION_IDENTITIES_STAGING_ONLY`.

The workflow requires exact current main SHA, latest exact-head main CI PASS, authorized issue still live, and dedicated staging D1 write secret. It runs `ensurePermissionRegistry()` — an existing append-only identity sync with code-owned semantics, registry revision and audit. It intentionally materializes **all source registry identities** (including 11 non-Payroll keys) but **grants nobody new permissions**. No salary/Staff writes, no worker deployment, no Production or outbound.

## Next separately gated work
1. Recheck D1 identity readback and Manager scoped role after sync.
2. Use dedicated synthetic PTE + Center fixture only, NEVER human Staff rate. Define reversible cleanup for mutable setup. Settlements are append-only/immutable, so leave irreversible financial E2E on isolated local database unless explicit staging fixture retention + archive contract is approved.
3. Run local in-memory targeted Payroll tests, then authorized real Manager/Staff runtime and negative 403/409 staging E2E; label contract-only distinct from live.
4. PAP-876 to adopt BO Table/Drawer/Full Detail; no backend duplication.

Do not infer BO Payroll production/shipping from this preflight or PR merge.
