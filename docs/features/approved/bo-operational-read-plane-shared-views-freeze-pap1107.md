---
title: PAP-1107 Shared BO Views Freeze persistence contract
spec_status: APPROVED
implementation_status: PARTIAL
canonical_repo: pino-core
authority: Founder PAP-1107 assignment and handoff comment 17025, under PAP-1067
---

# Shared Views Freeze wire contract

This is the Core-only additive extension of PAP-886/PAP-923. Source admission stops
before merge for the explicitly requested GPT architecture/security audit. Team OS
adapter adoption, browser geometry and authenticated staging acceptance remain
separate work. No HO persistent Views endpoint is introduced.

`PublicViewConfig.columns` accepts `frozenThrough?: string | null` alongside its
existing `order: string[]` and `visible: string[]` fields. The rest of the config
shape and response envelope remain unchanged. For example, a Staff view can use:

```json
{
  "search": "",
  "sort": null,
  "filters": [],
  "logic": "and",
  "groupBy": null,
  "hideEmptyGroups": true,
  "columns": {
    "order": ["name", "status", "center"],
    "visible": ["name", "status", "center"],
    "frozenThrough": "status"
  }
}
```

- Omission remains omission on storage/readback; old configurations stay valid.
- `null` explicitly means no optional frozen prefix. It remains null on readback.
- A string names the inclusive boundary of the visible logical column prefix
  after protected Identity. Hidden columns between Identity and the target do
  not become visible or frozen. One boundary cannot encode disjoint frozen sets.
- The target must be a registered module column present in both order and visible;
  it cannot be the protected display Identity or legacy record-id `id` key.
  Identity must be visible and first among display columns. A leading legacy `id`
  entry is accepted without treating it as the optional display boundary.
- Protected Identity and the Quick View opener remain permanently pinned;
  neither omission nor null unpins them. No client Identity override is added.
- The Core Identity declarations follow the existing public table field registry:
  students/staff/training-library/world/effects/web-cms → `name`, classes →
  `class`, training-register → `staff`, audit → `actor`. Future module admission
  must reconcile its display Identity with its allowed columns.
- Invalid boundaries return existing `INVALID_INPUT`/HTTP 400. No silent target
  normalization or hidden/private field discovery is added.

## Existing operations and concurrency

HTTP BO collection `/v1/team/bo/views/:module` supports GET and POST `{name,config}`;
item PATCH accepts `{expectedVersion,config}`, item DELETE `{expectedVersion}`;
`/:id/rename` PATCH accepts `{expectedVersion,name}`; `/reorder` PUT accepts
`{positions:[{id,expectedVersion,position}]}`. Responses retain `{data:...}` with
the typed configuration. Create returns 201; other successful operations return
200. There is no new single-item GET endpoint: create reads the stored row and
collection GET returns saved definitions. BO service-binding `views/:module`
operations use the same service/validator.

PATCH replaces all ordinary view configuration fields. For mixed-version BO
clients only, when an UPDATE omits `columns.frozenThrough` while the stored view
already has that optional key, Core retains the stored boundary (or stored null)
before validating the proposed full configuration. This is NOT a general partial
PATCH: search, filters, sort, grouping and order/visibility still replace as sent.
An explicit `frozenThrough: null` clears it; an explicit valid string changes it.
If a legacy client changes column visibility/order so the retained boundary is
invalid, validation rejects the update with HTTP 400 without altering the view.
Original legacy rows without the property remain without it after omitted updates.
Rename and reorder do not rewrite `config_json`, and preserve it in responses. Delete removes the version-matched definition, retaining audit.
Clients must use the returned incremented version; stale update, rename, reorder
or delete returns 409 without overwriting the current config. No auto-retry is
added. Old Core binaries do not preserve this field on decode; admit and stage
the Core contract before enabling the separate Team adapter adoption.

## Persistence and platform foundations

- **F1 — authority/identity:** Core `bo-shared-views` owns the saved metadata,
  within existing PINO organization/module namespaces; no entity records,
  canonical IDs or cross-module persistence access are introduced. This extends
  PLT-BO (`bo-operational-read-plane`) under current Jira PAP-1067/PAP-1107.
- **F2 — access/trust:** authenticated BO session, surface entry and module read
  permission remain mandatory. Writes additionally require global
  `bo.shared_view.manage`. The module allowlist is the public field projection,
  not a grant to read private values. There is no per-field grant expansion.
  Current organization-wide metadata routes pass an empty resource context and
  conservatively reject center-only grants, including other-center actors; this
  extension does not create center-owned views or widen those grants. Staff with
  module read can browse and cannot write without the separate manage grant.
- **F3 — lifecycle/time:** no new lifecycle; existing create/update/rename/order/
  delete, timestamps and version increments remain authoritative.
- **F4 — safety/concurrency:** migration 0139 already stores bounded valid JSON in
  `config_json` (32768 serialized characters). The optional key fits that column;
  **no DDL migration or live DB operation is required**. Existing 35KB HTTP body
  limit, config bound, D1 batch writes and version CAS remain in force.
- **F5 — audit:** existing per-operation audit continues; no raw configuration or
  private field values are newly added to audit payloads.
- **F6 — configuration:** this is presentation configuration, not Founder business
  policy, authorization policy, operational decision or deployment configuration.
- **F7 — failures:** existing 400/401/403/404/409 behavior and fail-closed stored
  config validation remain. Malformed stored Freeze is rejected, never silently
  dropped or rewritten. No fallback persistence or fake runtime proof is added.

## Evidence boundary

The PAP-1107 policy suite covers absent/null/string values, malformed/unknown/
private/hidden/protected targets, Identity ordering and size limits. Local D1
roundtrip tests cover two synthetic Manager sessions, create/list/update,
rename/reorder/delete, version conflicts, legacy rows and BO service binding.
HTTP tests use synthetic session/grant fixtures with the real Access evaluator
and D1 Saved Views service; they do not claim live login or staging acceptance.
Current center-only access is denied rather than inferred from a supplied Center.
Exact commit, changed-file manifest, lint/type/build and CI receipts belong to the
PR and PAP-1107. No production, permission provisioning or Team #957 edits occur.
