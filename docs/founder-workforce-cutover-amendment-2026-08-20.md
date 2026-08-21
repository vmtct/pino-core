---
title: Founder Workforce Notion-to-Core Cutover Amendment
spec_status: APPROVED
authority: Explicit Founder instruction 2026-08-20
---

# Founder Workforce Notion-to-Core Cutover Amendment

> Superseded for Staff/User migration and cutover by `docs/founder-greenfield-workforce-rebaseline-2026-08-20.md`. Preserved as history only; private-document architecture survives through the native flow.

This amendment supersedes older wording that allowed Staff operational/profile, Shift/Week/Schedule, Check-in/out, Timesheet, or their runtime configuration to remain temporarily in Notion.

At cutover, Core/D1 is the sole runtime authority for those datasets. Notion is permitted only as a one-time read-only migration source. Team OS consumes private Core contracts and must not require the related Notion database IDs or use Notion page IDs, Mobile, username, or `?t=` as identity or authority.

`User != StaffMember`; Access owns User and the explicit link, Workforce owns StaffMember. Founder uses a real ACTIVE StaffMember and the same self-only authorization path. Staff document bytes use a dedicated private object-store binding; D1 stores metadata and provenance. No public URL or public media bucket is permitted.

The approved work is bounded into `workforce-staff-records`, `workforce-shift-operations`, and `workforce-timekeeping`, followed by Team OS/Access cutover. It preserves current compatibility behavior only. `workforce-scheduling` remains `PROPOSAL_ONLY`; no TE-monthly or PA/TA-weekly planning authority is created.

No production D1 migration, Notion import, R2 upload, DNS/Access policy mutation, or deployment is authorized by this amendment.
