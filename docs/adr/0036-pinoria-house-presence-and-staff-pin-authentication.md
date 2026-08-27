---
title: ADR 0036 - Pinoria House presence, outbox projection, and staff PIN authentication
status: accepted
date: 2026-08-26
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
---

# ADR 0036: Pinoria House presence, outbox projection, and staff PIN authentication

## Context

The daily reception loop requires faster staff authentication, House-wide learner presence independent of class Attendance, canonical first-time characters, and an offline-safe TV experience. Current Team authentication assumes Cloudflare Access email OTP, and the current TV polls an Arrival projection without durable event ordering.

## Decision

1. Keep the configured Team perimeter, but permit TOS staff to establish the application principal with a Core-verified login identifier + PIN and opaque short-lived session. PIN authentication does not carry or replace Core authorization.
2. Keep `StudentVisit` as canonical House presence. Do not overload Session Attendance.
3. Add a Core Pinoria module for ten preset templates, one canonical character per learner, ordered Center outbox events, and read-only snapshot/event projection contracts.
4. First character provisioning, visit open, audit, receipt, and arrival outbox event share one atomic command. Check-out, audit, receipt, and departure event share one atomic command.
5. TV is an independent read-only projection. It consumes ordered events for latency and reconciles from current snapshot after reconnect or cursor gaps.
6. Treat the old full UI branch as visual evidence only and selectively port rendering/motion code from current main.

This decision supersedes only the claim in the Access v1 spec that approved-email OTP is the sole initial staff login method. User/Staff separation, permissions, scopes, TOS entitlement, Founder recovery, and server-side deny-by-default remain unchanged.

## Consequences

- New credential/session security and additive persistence are required.
- TV outages cannot corrupt presence truth; event delivery becomes retryable projection work.
- Character rendering becomes deterministic from canonical config.
- A separate release audit must validate PIN brute-force protections, cookie boundaries, event reconciliation, load at 40+ characters, and rollback before production.
