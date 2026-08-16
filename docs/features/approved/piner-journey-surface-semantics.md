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

The surface must keep three ideas separate:

- learner/package position;
- the canonical scheduled Syllabus occurrence;
- attendance-based milestones.

They are related but they are not the same clock.

## Package-relative Journey window

For Paths that use a 12-session package Journey surface, Piner numbers the visible Journey relative to the learner's package start.

`Buổi 1` means the learner's first scheduled session in the active package.

The content inside that slot must retain the canonical Syllabus identity/topic for the actual PINO curriculum occurrence that the session belongs to.

Example: a learner enrolls during a later point in the shared Syllabus calendar.

- Piner shows the learner's first scheduled occurrence as `Buổi 1`.
- The topic/title comes from the actual canonical Syllabus occurrence at that time.
- The next scheduled occurrence becomes `Buổi 2`, and so on.

Piner must not pretend that the learner joined at global curriculum week 1.

## Occurrence reference code

The parent-facing Journey should not expose raw labels such as `W8`, because they create unnecessary confusion between learner-relative package position and the shared PINO Syllabus calendar.

A scheduled topic may instead carry a small opaque occurrence/reference code supplied by the canonical schedule/Syllabus read model, for example:

`26B08`

The purpose of this code is operational traceability for PINO Team while remaining unobtrusive to parents. Parents do not need to decode it.

Piner must not independently derive business meaning from the code. The code is a display/reference identifier, not the learner's Journey position and not a replacement for canonical IDs.

## Current package context

Every active Path Journey must expose a compact `Current package` section with parent-readable schedule context:

- package/trial start date;
- package/trial end date;
- current access state such as Active, Trial, or Expired;
- recurring day(s) of week currently attached to the learner/package schedule;
- learner's selected class time / attendance window;
- schedule mode where useful, such as `Fixed slot` or `Flexible studio window`.

This information is contextual, not a learner-progress metric.

For PianoHouse, rolling enrollment can coexist with a fixed selected slot.

For ArtChitect, rolling enrollment can coexist with a flexible studio window.

Do not use the word `rolling` alone to imply schedule flexibility.

## Scheduled slot versus attendance

A scheduled package slot remains part of the Journey even when the learner misses the occurrence.

Therefore:

- attended;
- absent with permission;
- absent without permission;
- current; and
- upcoming

are runtime states attached to a scheduled Journey slot. They are not reasons to remove or renumber the slot.

A missed session remains visible so the family can understand which Syllabus topic occurred during the learner's package.

This does not mean missed attendance grants skill exposure, mastery, Evidence, Assessment, or Achievement.

## Timeline interaction

For schedule-based Journey rails:

- the current scheduled slot should be centered/focused when the Journey opens;
- the family may scroll left to past slots and right to upcoming slots;
- horizontal scrolling must be contained to the rail itself and must not widen or horizontally scroll the rest of the Journey screen;
- future slots remain visible enough for orientation without implying that gated learning resources are already unlocked.

The rail is a presentation projection over canonical scheduled occurrences, not a new source of scheduling truth.

## Little Piner Art

### Primary Journey projection

The primary Little Piner Art Journey is Syllabus/package-aligned rather than a pure personal attended-session sequence.

Piner shows the 12 scheduled Syllabus topics belonging to the learner's active package window, with learner-relative `Buổi 1..12` numbering and canonical topic titles.

The surface may summarize separately:

- how many scheduled topics have elapsed;
- how many sessions the learner actually attended;
- how many were missed or missed with permission.

### Little Checkpoints remain attendance-based

The Little Checkpoint counter remains a separate attended-session clock.

Current approved baseline remains:

- 4 qualifying attended sessions -> Little Checkpoint 1;
- 8 qualifying attended sessions -> Little Checkpoint 2;
- 12 qualifying attended sessions -> Little Checkpoint 3.

A missed Syllabus slot remains visible in the Journey but does not increment this attended-session counter.

This revision changes the primary Journey projection, not the attendance-based checkpoint policy.

### Future-topic visibility

Piner should allow the family to look ahead beyond the current topic, including:

- future topics in the active package; and
- a bounded sneak peek of later Syllabus themes where available.

The purpose is orientation and re-enrollment motivation, not early access to Premium curriculum resources.

## ArtChitect Foundation

ArtChitect Foundation uses the same package-relative scheduling principle.

The visible 12-session Foundation rail is a learner package window over canonical Syllabus occurrences.

- `Buổi 1` = first scheduled ArtChitect occurrence in the learner's package.
- Topic/title = canonical topic for the actual shared Syllabus occurrence.
- A small occurrence code may be rendered for Team traceability instead of a parent-facing `W#` label.
- Missed sessions remain visible and retain their topic.
- A scheduled slot having occurred does not automatically mean the learner gained mapped skill exposure or completed the corresponding worksheet/skill requirement.

Worksheet exposure, skill coverage, Evidence, Assessment, and Achievement remain distinct from the schedule rail.

## ArtChitect Specialization cluster hierarchy

A roadmap level/branch may be a cluster containing multiple child specializations rather than one flat node.

For example, the Character L1 cluster may contain child specializations such as:

- Chibi;
- Truyện tranh;
- Hoạt hình;
- Anime;
- Bán hiện thực.

The exact taxonomy remains Founder-configurable/versioned unless separately approved as fixed curriculum content.

Piner should make completed and active children visibly illuminated while future/locked children remain distinguishable.

If the high-level roadmap cannot legibly render all children, tapping/clicking the cluster opens a deeper child-level view.

The cluster is presentation/topology over canonical child progress; it must not collapse multiple child achievements into one fake global ArtChitect level.

## Package period visibility and renewal direction

Every Path Journey surfaces the current package/trial period and schedule context so the Parent can understand when access started, when it ends, and when the learner normally attends.

This may later support renewal reminders and promotional renewal policy.

Current future direction includes a possible reminder before expiry and a 5% next-package renewal incentive when renewed before a Founder-configured cutoff. The exact cutoff day, eligibility, stacking, pricing, and billing behavior are not approved by this document and must not be hard-coded yet.

## Trial / expired Journey state

When Trial or Premium access expires:

- prior achieved Journey history remains visible;
- owned Collection/Artifact history remains governed by durable ownership policy;
- new progression and future unlocks show an explicit locked/access-ended state;
- Piner provides a clear but non-hostile Premium continuation CTA.

The screen must not rely only on subtle header text to communicate expiry.

## Acceptance Criteria

- A learner joining later in the shared Syllabus calendar can see their first package occurrence as `Buổi 1` while retaining the actual canonical topic.
- Parent-facing Journey does not need to display confusing raw `W#` labels; a small opaque occurrence code such as `26B08` may be rendered for Team traceability.
- Current package shows start date, end date, recurring DOW, class time/window, and schedule mode where relevant.
- The current slot is centered when a schedule rail opens and the rail scrolls locally without breaking the rest of the screen layout.
- A missed occurrence remains on the package Journey with its original topic and attendance state.
- Little Piner primary 12-slot Journey reflects scheduled Syllabus topics, while Little Checkpoints still count qualifying attended sessions at 4/8/12.
- ArtChitect Foundation uses scheduled package slots without falsely granting skill exposure for missed sessions.
- ArtChitect roadmap can represent an L1 cluster with child specializations and child-level active/completed/locked states.
- Future Syllabus topics may be previewed without granting unearned curriculum access.
- Expired Trial/Premium makes progression lock explicit while retaining achieved history.

## Related

- `piner-journey-architecture.md`
- `piner-member-space.md`
- `piner-home-state-engine.md`
- `../current/syllabus.md`
- `../current/session-management.md`
