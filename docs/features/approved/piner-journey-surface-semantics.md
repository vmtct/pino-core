---
title: Piner Journey Surface Semantics
spec_status: APPROVED
implementation_status: NOT_STARTED
canonical_repo: pino-core
authority: Founder-approved product behavior and implementation authority
surfaces: piner, pino-core, pino-team-os
related_adrs:
code_modules:
---

# Piner Journey Surface Semantics

## Intent

Clarify how Piner renders a learner's package-relative Journey when curriculum content follows PINO's shared Syllabus calendar and learners may enroll at any point in that calendar.

This document explicitly reconciles two previously overloaded ideas:

- learner/package progression; and
- attendance-based milestones.

They are related but are not the same clock.

## Package-relative Journey window

For Paths that use a 12-session package Journey surface, Piner numbers the visible Journey relative to the learner's package start.

`Surface slot 1` means the learner's first scheduled session in the active package.

The content shown inside that slot must retain the canonical Syllabus identity/topic for the actual PINO curriculum week that the session belongs to.

Example:

A learner upgrades/enrolls during PINO Syllabus week 8.

- Piner shows that first scheduled occurrence as `Buổi 1` for the learner's package.
- The topic/title still comes from canonical Syllabus week 8.
- The next package slot is `Buổi 2`, mapped to the next applicable Syllabus occurrence.

The UI must not pretend that the learner joined PINO at global curriculum week 1.

## Scheduled slot versus attendance

A scheduled package slot remains part of the Journey even when the learner misses the occurrence.

Therefore:

- attended;
- absent with permission;
- absent without permission; and
- upcoming

are attendance/runtime states attached to a scheduled Journey slot, not reasons to remove or renumber that slot.

A missed session remains visible so the family can understand which Syllabus topic occurred during the learner's package.

This does not mean that missed attendance grants skill exposure, mastery, evidence, or achievement.

## Little Piner Art

### Primary Journey projection

The primary Little Piner Art Journey is now Syllabus/package-aligned rather than a pure personal attended-session sequence.

Piner should show the 12 scheduled Syllabus topics belonging to the learner's active package window, with learner-relative slot numbering and canonical Syllabus titles.

This explicitly supersedes the prior interpretation that `6 / 12` on the primary Journey surface means six qualifying attended sessions.

A better interpretation is equivalent to:

- `6 / 12 scheduled topics have occurred`;
- alongside the separate attendance summary, for example `5 attended · 1 absent with permission`.

### Little Checkpoints remain attendance-based

The Little Checkpoint counter remains a separate attended-session clock.

Current approved baseline remains:

- 4 qualifying attended sessions -> Little Checkpoint 1;
- 8 qualifying attended sessions -> Little Checkpoint 2;
- 12 qualifying attended sessions -> Little Checkpoint 3.

A missed Syllabus slot remains visible in the Journey but does not increment this attended-session counter.

This revision changes the primary Journey projection, not the existing distinction between attendance-based checkpoint policy and curriculum/Syllabus schedule.

### Future-topic visibility

Piner should allow the family to look ahead beyond the current/elapsed topic, including future topics in the active package and a bounded sneak peek of future Syllabus themes where available.

The purpose is orientation and re-enrollment motivation, not to grant access to future Premium curriculum resources prematurely.

Future-topic titles/presentation are read models. Eligibility, actual package continuation, and content unlock remain canonical policy decisions.

## ArtChitect Foundation

ArtChitect Foundation should use the same package-relative scheduling principle.

The visible 12-session Foundation rail is a learner package window over canonical Syllabus occurrences.

- Surface `Buổi 1` = first scheduled ArtChitect occurrence in the learner's package.
- Topic/title = canonical Syllabus topic for the real PINO curriculum week.
- Missed sessions remain visible and retain their topic.
- A scheduled slot having occurred does not automatically mean the learner gained the mapped skill exposure or completed the corresponding worksheet/skill requirement.

Worksheet exposure, skill coverage, Evidence, Assessment, and Achievement remain distinct from the schedule rail.

This explicitly clarifies that `12 sessions on the Journey surface` means scheduled package occurrences, not twelve independently created per-Student content objects.

## ArtChitect Specialization cluster hierarchy

A roadmap level/branch may be a cluster that contains multiple child specializations rather than one flat node.

For example, the Character L1 cluster may contain child specializations such as:

- Chibi;
- Truyện tranh;
- Hoạt hình;
- Anime;
- Bán hiện thực.

The exact taxonomy remains Founder-configurable/versioned unless separately approved as fixed curriculum content.

Piner should make completed and active children visibly illuminated while future/locked children remain distinguishable.

If the high-level roadmap cannot legibly render all children, tapping/clicking the cluster should open a deeper view showing child-level states.

The cluster is presentation/topology over canonical child progress; it must not collapse multiple child achievements into one fake global ArtChitect level.

## Package period visibility

Every active Path Journey should make the learner's current access/package period visible to the Parent in human-readable form, including:

- package/trial start date;
- package/trial end date;
- current state such as active, Trial, or expired.

This is informational parent-facing context, not the primary child-facing hero.

The package period may later support renewal reminders and promotional renewal policy.

Current future direction includes a possible reminder before expiry and a 5% next-package renewal incentive when renewed before a Founder-configured cutoff. The exact cutoff day, eligibility, stacking, pricing, and billing behavior are not approved by this document and must not be hard-coded yet.

## Trial/expired Journey state

When Trial or Premium access expires:

- prior achieved Journey history remains visible;
- owned Artifacts/Collection items remain governed by durable ownership policy;
- new progression and future unlocks must show an explicit locked/access-ended state;
- Piner should provide a clear but non-hostile Premium continuation CTA.

The screen should not rely only on subtle header text to communicate expiry.

## Acceptance Criteria

- A learner joining during Syllabus week 8 can see their first package occurrence as `Buổi 1` while the topic remains the week-8 Syllabus topic.
- A missed occurrence remains on the package Journey with its original topic and an attendance state.
- Little Piner primary 12-slot Journey reflects scheduled Syllabus topics, while Little Checkpoints still count qualifying attended sessions at 4/8/12.
- ArtChitect Foundation uses scheduled package slots without falsely granting skill exposure for missed sessions.
- ArtChitect roadmap can represent an L1 cluster with child specializations and child-level active/completed/locked states.
- Future Syllabus topics may be previewed without granting unearned curriculum access.
- Every Path Journey surfaces package/trial start and end dates.
- Expired Trial/Premium makes progression lock explicit while retaining achieved history.

## Related

- `piner-journey-architecture.md`
- `piner-member-space.md`
- `piner-home-state-engine.md`
- `../current/syllabus.md`
- `../current/session-management.md`
