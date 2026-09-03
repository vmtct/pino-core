---
title: Workforce Timekeeping Center QR Presence Handoff v1
document_type: IMPLEMENTATION_HANDOFF
feature_id: workforce-timekeeping
spec_status: APPROVED
implementation_status: PARTIAL
handoff_status: READY_FOR_IMPLEMENTATION
canonical_repo: pino-core
parent_spec: docs/features/approved/workforce-timekeeping.md
---

# Workforce Timekeeping Center QR Presence Handoff v1

## Purpose

Extend WFM-TIME with a Center QR marker verification contract that can later be consumed by CHECK_IN and CHECK_OUT before TimekeepingSession mutation.

## Scope

- Static physical QR encodes only an opaque, non-secret marker id using `pino://center-presence/<marker-id>`.
- Core resolves the marker server-side and verifies ACTIVE status plus exact Center match.
- Successful verification yields normalized ephemeral evidence bound to `CHECK_IN | CHECK_OUT` and verification time.
- `CenterQrTimekeepingPolicyGate` strips client-forged presence claims, verifies raw marker payload, and forwards only normalized evidence to the downstream policy gate.
- Raw QR payload is not persisted in TimekeepingSession or success audit.
- Evidence assurance is explicitly `MARKER_ONLY` because a photographed static QR can be replayed remotely.

## Non-goals

No camera implementation, Team OS central button, marker persistence/migration, network/geofence evidence, rotating QR, device attestation, production policy change, deploy, or production mutation.

## Ownership

WFM-TIME owns marker verification semantics as part of actual-attendance mutation eligibility. PLT-TOS owns scanner UI. WFM-DUTY owns briefing/submission/override gates but not QR semantics.

## Trust and threat model

A static physical QR is not a strong proof of physical presence because the image may be copied. `MARKER_ONLY` must therefore remain an explicit assurance level. Policy Center may later require additional ephemeral evidence such as trusted network, geofence, rotating challenge, or device-bound proof without changing TimekeepingSession persistence.

## Runtime contract

`CenterQrPresenceVerifier` accepts payload, expected Center, action, and scan time. It fails closed for malformed payload, unknown marker, revoked marker, or Center mismatch. Marker lookup is behind a typed provider port.

The policy adapter may require QR for CHECK_IN, CHECK_OUT, both, or neither. Missing required QR is denied with `CENTER_QR_REQUIRED`. A verified result is forwarded as `evidence.centerPresence`; raw `centerQrPayload` and any client-supplied `centerPresence` are removed before downstream policy evaluation.

## Mutation boundary

This handoff does not change TimekeepingSession persistence or production wiring. The adapter is ready to sit in front of the existing fail-closed `TimekeepingPolicyGate`, while WFM-TIME remains the sole writer of `OPEN -> CLOSED` TimekeepingSession lifecycle.

## Required tests

Cover valid active marker, malformed payload, unknown marker, revoked marker, Center mismatch, action binding, required-QR denial, forged presence stripping, downstream normalized evidence, and absence of raw payload persistence.

## Rollout

No production behavior changes in this handoff. Scanner UX and actual requirement activation require separate exact-head validation and independent PRE-MAIN review.
