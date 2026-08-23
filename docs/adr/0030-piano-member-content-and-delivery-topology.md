# ADR 0030: Piano member content and delivery topology

## Status

Accepted

## Context

ADR 0029 established the greenfield learner, commercial, delivery, participation, and Open Studio ontology. The Founder subsequently completed the bounded technical design for Piano repertoire/progression, member-facing content access, Specialty catalog depth, date-of-birth precision, Open Studio experience vocabulary, and the physical/topological details required by PianoHouse, Artchitect, and Little Piner delivery.

These decisions amend implementation authority without reopening ADR 0029's principal separation of identity, commercial entitlement, recurring placement, dated delivery, participation truth, and PLG entitlement. Existing learner/delivery/Open Studio runtime and rows remain mock/prototype evidence rather than target authority.

## Decision

### Learner identity and date-of-birth precision

Public Registration requires birth month and year only. Registration and Student identity store `birth_year`, `birth_month`, nullable `birth_day`, and `birth_precision = YEAR_MONTH | FULL_DATE`. Public intake uses `YEAR_MONTH` and never fabricates day `01`. Promotion preserves precision. A later authorized enrichment may move `YEAR_MONTH -> FULL_DATE` with provenance; silent downgrade is forbidden.

### Specialty catalog and entitlement

Specialty is Path-scoped and owns Family, integer Level, and bounded AND-only prerequisites. `specialty_families`, `specialty_modules`, and `specialty_prerequisites` are canonical catalog facts. V1 prerequisite kinds are `MODULE` and `FAMILY_LEVEL`; no generic boolean/rules DSL is introduced.

Specialty owns roadmap identity, family, level, and prerequisites. Syllabus owns instructional description, skill summary, age fit, media, and practice material. Piano links `Syllabus -> PianoRepertoireItem -> SpecialtyModule` where applicable; non-repertoire Paths may link Syllabus directly to SpecialtyModule. One instructional item cannot declare contradictory Specialty ownership through both paths.

`specialty_entitlements` is the narrow historical fact that a Student was granted a Specialty right from `PURCHASED | BUNDLED | CAMPAIGN | ADMIN_GRANT`. It does not own price, package/session accounting, or delivery units. Preview and Open Studio exposure never create Specialty Entitlement.

### Running Class delivery topology and physical space

A Running Class is one weekly delivery window with one weekday, Path, Learning Space, local window, and topology. Canonical topologies are `FIXED_COHORT`, `FLEXIBLE_STUDIO`, and `OVERLAPPING_COHORT`. Rolling Enrollment is admission/commercial behavior, not topology.

Current intended mapping is PianoHouse to `FIXED_COHORT`, Artchitect to `FLEXIBLE_STUDIO`, and Little Piner Art/Piano to `OVERLAPPING_COHORT`.

`learning_spaces` is a narrow Center-owned physical primitive with optimal and optional hard concurrent capacity. It is not a generic resource engine. Running Classes sharing a Learning Space participate in the same interval-based physical-capacity resolution.

Artchitect flexible placement records `planned_entry_local_time` and `planned_duration_minutes` on Enrollment. The canonical Session remains the full Studio Window; learner-facing projections may show the placement interval. Capacity is maximum concurrent interval occupancy, never raw Enrollment count.

`running_class_blocks` records bounded `LEARNING | BRIDGE | TRANSITION` offsets. A shared Bridge Block can explain intentional overlap between Little Piner classes to Workforce/TOS, but is not a Session, Attendance, Service Unit, Booking, or extra class and never bypasses physical capacity.

### Session syllabus

Session may reference nullable `primary_syllabus_id` as a shared class plan. It is not universally authoritative for each learner. Artchitect, Little Piner, and self-paced delivery may leave it null; actual learner content remains recordable through Classroom Diary.

### Open Studio vocabulary and listing

Open Studio experience values are exactly `KHAM_PHA`, `CAO_CAP`, and `CHUYEN_DE`. They describe discovery, structured Premium-level exposure, and concrete Specialty exposure respectively. `PREMIUM` and `SPECIALTY` are product/access relationships and are not Open Studio experience enum values.

`OpenStudioListing` references Session, Syllabus, experience type, booking window, and lifecycle. It does not duplicate Path or Specialty IDs when Syllabus resolves them. `CHUYEN_DE` requires Syllabus to resolve one SpecialtyModule, through Piano repertoire linkage or direct non-repertoire linkage.

### Piano repertoire and progression

`piano_repertoire_items` owns canonical Piano song identity and stable repertoire class `KHOI_HANH | HANH_TRINH | CHUYEN_DE`. `CHUYEN_DE` requires Specialty linkage. Classification is catalog metadata, never current access state.

Progression is repertoire-internal rather than a global Student level. Versioned profiles initially contain two milestones for `KHOI_HANH_V1`, ten for `HANH_TRINH_V1`, and four for `CHUYEN_DE_V1`. Only Hành Trình labels are approved: `SING`, `PLAY`, `MELODY`, `TWO_HANDS`, `PERFORM`, `ARPEGGIO`, `NEW_KEY`, `HARMONY`, `EXPRESSION`, `PERFORM_PLUS`. Unapproved labels are not invented.

Repertoire milestone specs may specialize a shared milestone for one song. Student repertoire progress is durable learning truth. Non-voided milestone achievement is sequential; correction voids with actor/reason and never hard-deletes. Current milestone is derived, and no mutable global `current_level` is stored.

### Member content access and preview

Member Content Access is a separate feature from physical Open Studio participation. It evaluates House Membership, Subscription, Specialty Entitlement, temporary Premium Access Grant, repertoire/content classification, learning history, preview assignment, effective Policy, and requested capability. It returns `FULL | BASELINE | PARTIAL_PREVIEW | LOCKED_DISCOVERABLE | HIDDEN` plus machine action `UPGRADE_PREMIUM | ADD_SPECIALTY | RENEW_SUBSCRIPTION | NONE`.

Canonical learning truth is always captured. Entitlement controls reveal/use, never whether Attendance, Diary, progression, or evidence exists. Subscription lapse preserves House Membership, learning history, and discoverable PLG content.

`premium_access_grants` is an effective-dated `HOUSE | PATH` temporary grant with `POLICY | CAMPAIGN | ADMIN` provenance. Normal Subscription access does not create a redundant grant, and no `student_trials` resurrection is allowed.

Practice pages expose domain capabilities rather than visual masking instructions. Paid original media must not be delivered merely to hide it in CSS.

Piner Hành Trình library is a projection of learned/current repertoire plus exactly one active staff-curated preview. `member_content_preview_assignments` preserves deterministic assignment, replacement, conversion, and expiry. V1 normal source is `STAFF`; automated recommendation is deferred.

Targeted Piano preview grants only `PAGE_1` and `RIGHT_HAND_GUIDANCE`, returns `PARTIAL_PREVIEW`, and creates no commercial or physical entitlement. Full entitlement overrides preview.

## Rationale

The amendments preserve one owner per fact: Specialty roadmap is separate from instructional content; physical topology is separate from commercial admission; repertoire classification and progression are separate from access; learning truth is separate from member reveal; and Open Studio experience language is separate from product-depth ontology.

## Alternatives considered

- Encode Specialty prerequisites in a generic rules engine: rejected; bounded AND-only rows cover V1.
- Treat each Studio learner interval as a Session: rejected; the canonical Session is the dated Studio Window.
- Treat Bridge overlap as an extra class or capacity exception: rejected; it is structural context only.
- Store one global Piano level per Student: rejected; progression is repertoire-specific and versioned.
- Use repertoire flags or duplicate free Syllabi for access: rejected; typed Policy and entitlement evaluation govern reveal.
- Generate previews algorithmically in V1: rejected; selection is staff-curated and persisted.

## Consequences

- The five learner/content feature contracts and runtime handoffs may now specify exact persistence, permission, policy, transaction, error, test, and rollout contracts.
- The future destructive runtime rebase may rebuild mock learner/delivery/Open Studio persistence, but must preserve platform foundations and opaque audit history.
- Existing runtime schemas and old feature documents do not override this target model.

## Invariants

- Never fabricate a DOB day or silently reduce DOB precision.
- Specialty preview/exposure is not Specialty Entitlement.
- Running Class has one weekday/window/topology and one Learning Space.
- Bridge Block never bypasses physical capacity.
- Open Studio experiences are exactly `KHAM_PHA | CAO_CAP | CHUYEN_DE`.
- Learning truth is captured independently of member content entitlement.
- Preview is not Subscription, Specialty Entitlement, Service Unit, Enrollment, or Open Studio Pass.
- Piano current milestone is derived from durable achievements.

## Migration / rollout

This ADR authorizes documentation and governance only. Runtime schema changes, destructive reset, D1 mutation, deployment, and cross-repository implementation require the registered handoffs and separate slice authorization.

## Supersedes / superseded by

This ADR supplements ADR 0029 and supersedes only conflicting implementation details: ADR 0029's Open Studio experience labels, any interpretation that omitted DOB precision, delivery topology/Learning Space/Bridge Block, or the bounded Piano/member-content contracts recorded here. ADR 0029 remains untouched and authoritative for its unaffected decisions.
