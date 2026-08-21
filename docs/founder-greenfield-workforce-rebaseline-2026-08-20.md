---
title: Founder Greenfield Workforce Rebaseline
spec_status: APPROVED
implementation_status: IMPLEMENTED
authority: Founder decision superseding Staff/User migration decisions dated 2026-08-20
---

# Founder Greenfield Workforce Rebaseline

PINO Core Staff, User, and future Workforce operations are greenfield. Core creates every User and StaffMember natively with platform UUIDv7 identity. Staff/User data is not imported from Notion or any legacy system, and no source ID, mapping, checksum, timestamp, provenance, enrichment, inventory, cutover, or rollback-to-Notion requirement remains in their release path.

This decision supersedes the StaffMember migration sections of `founder-product-decisions-2026-08-20.md`, the migration/cutover wording in `founder-workforce-cutover-amendment-2026-08-20.md`, and the v1 Workforce identity/staff-record handoffs. Those documents remain history; this amendment governs conflicts.

SQL migrations remain required. Generic `legacy_id_mappings` remains available for unrelated domains, but Staff/User must not use it. Notion is outside Staff/User/Shift/Schedule/Timekeeping runtime and migration scope.

`User != StaffMember`; either may exist independently. Cloudflare Access subject/email are authentication mappings to User, never Staff identity. Linking is explicit and server-authoritative; similarity is forbidden. Founder bootstrap creates a protected User only. TOS requires ACTIVE User, a real linked ACTIVE StaffMember, and an effective TOS/BOTH permission; BO is independent and there is no `team.tos.access`.

Native Staff Records retains display label, status, email, mobile, employment type, department, role label, DOB, gender, government ID and issue date/place, legal address, and start date. `App Access` and `Companion Access` are removed as Notion-shaped authorization hints; canonical access belongs to Access Control.

Private document bytes live only in `STAFF_DOCUMENTS` R2 and D1 stores canonical metadata. There is no public URL, `MEDIA` reuse, source metadata, or binary column. V1 supports upload plus list/get; replacement, revision, and delete are deferred.

Access Control remains PARTIAL and Workforce Scheduling remains PROPOSAL_ONLY. No production/shared D1, R2, Access, DNS, deploy, Notion, or import mutation is authorized.
