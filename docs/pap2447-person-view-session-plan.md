# PAP-2447 — Person VIEW lifecycle planning

Under PAP-1523 Founder Person Impersonation V1, explicit Founder decision B. Historical M2.2 control-plane planning record; see the current delivery status below. No public support endpoint or ordinary subject login is admitted by this plan.

- Issuance requires server-owned current eligibility and a fresh same-actor result of StaffPasswordService.verifyCurrentPassword. A conservative 60-second proof-age cap is proposed; never accept a client-supplied proof or allow reuse. The future repository must enforce uniqueness of step-up proof references and issue/audit atomically.
- Absolute 15-minute expiry is measured at issue, never reset at activation. Pending launch cannot read. Activation plans bind the exact current target/actor/scope and version; only a repository CAS against an unused launch digest and current state, with atomic audit, can consume it. No concurrent CAS guarantee is claimed by a pure function.
- Revocation is monotonic and remains possible after target eligibility loss or expiration. A caller must establish authenticated issuer ownership or exact support-context ownership; idempotence means a repeat produces no new transition.
- Every protected request must validate the distinct support credential, re-read durable state and fresh authority, enforce a narrow read operation allowlist, and recheck before returning sensitive data. Never pass this plan to an ordinary member/staff auth path.
- Historical migration-TBD note superseded: the M2.2 durable session schema (MIG-0214) and unmounted lifecycle were merged and delivered to Staging. This is not G3/G4 or Founder Gate2.

## Current implementation boundary (2026-11-29)

- M2.2: migration 0214_person_view_support_sessions.sql is immutable applied history. Session issuance, activation CAS, audit and revocation are implemented but not mounted as a public Person VIEW service.
- M2.3: the separately validated local candidate composes current originating session checks, bound lifecycle and exact scoped read adapters. Companion origin-binding SQL is unnumbered; migration admission must follow the canonical ledger. Do not reuse or edit the separately reserved staff-photo migration.
- Browser component tests passed 20/20. The synthetic Chromium rehearsal did not pass and remains outside the validated candidate. Chrome CDP is the normal subsequent QA path, not a substitute for admission or successful browser verification.
- Before runtime mounting: verify trusted target origin topology, dedicated support context isolation, actual provider and host routing, strict security headers, and the HO/BO deep-link inventory. The canonical application origins are not themselves proof of a dedicated support boundary. Do not weaken existing host, session, grant or browser isolation checks.
- Before G3/G4: numbered migration, fresh/upgrade rehearsal, protected CI and guarded Staging serving evidence; exact synthetic role/subject/Center/program/guardian positive and negative browser tests, expiry/revoke and cleanup. No real data writes, ACT expansion, Production or Founder Gate2 are implied.
