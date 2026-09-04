---
title: Workforce Timekeeping Center Network Presence Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-timekeeping
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
parent_spec: docs/features/approved/workforce-timekeeping.md
---

# Workforce Timekeeping Center Network Presence Handoff v1

## Purpose
Use the Center's active public network as an ephemeral presence signal for CHECK_IN/CHECK_OUT.

## Scope
- Authenticated Center laptop agent heartbeats to Core.
- Core trusts only `CF-Connecting-IP` observed at the heartbeat endpoint.
- D1 stores one operational network anchor per Center: public IP, observed time, status.
- Staff timekeeping receives source IP only through trusted transport context, never request body.
- Presence requires ACTIVE anchor, freshness, exact public-IP match, and action binding.
- Normalized `CENTER_NETWORK` evidence excludes raw IP before reaching policy.

## Ownership
WFM-TIME owns network-presence verification and anchor persistence. WFM-DUTY owns briefing/submission/override gates. PLT-TOS owns center-button UX and must supply its Worker-observed source IP through the service-binding transport context.

## Trust and threat model
Shared public IP proves network co-location, not a specific room/device. VPN/proxy can weaken this signal; unavailable, stale, or mismatched anchors fail closed once enforcement is enabled. SSID and QR are not canonical authority.

## Runtime contract
`CenterNetworkPresenceService.recordHeartbeat()` accepts server-observed source IP and refreshes the Center anchor. `verify()` checks ACTIVE anchor, freshness, exact IP match, and action binding.

`WorkforceTransportContext.serverObservedIp` is a trusted service-binding field, separate from `WorkforceRequest.body`. `WorkforceTimekeepingService` strips client-supplied `centerNetwork` evidence. Before enforcement is enabled, a missing/stale/mismatched anchor yields no `CENTER_NETWORK` proof and does not itself block timekeeping; a valid anchor may contribute normalized proof. A later policy rollout may require that proof and deny when it is absent.

## Persistence and transport
Migration `0069_workforce_center_network_presence.sql` adds the operational anchor table without changing `TimekeepingSession` schema. `/v1/workforce/center-network/heartbeat` requires the Center agent bearer secret and reads `CF-Connecting-IP`; response data excludes raw IP.

## Privacy
Raw IP exists only in the operational Center anchor. It must not be copied into `TimekeepingSession`, normalized policy proof, or workforce business audit payload.

## Non-goals
No QR, SSID authority, camera, geofence, payroll semantics, production enforcement, deploy, production token materialization, or production data mutation.

## Next step
PLT-TOS must pass its Worker-observed staff request IP through the trusted service-binding transport context. A later rollout slice may require `CENTER_NETWORK` evidence for CHECK_IN/CHECK_OUT after staging validation and independent audit.
