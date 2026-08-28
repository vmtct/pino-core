# Business modules

Business capabilities in `pino-core` live under this directory as modules inside the modular monolith.

Current modules include access control, catalog, center, delivery, identity, learning progress, media, member content, membership, Open Studio, operating cycle, participation, policy center, Toppi, and workforce. Catalog and Delivery contain the greenfield Path/Specialty/Syllabus, Piano Repertoire and Practice Page catalog, Learning Space, Running Class topology, calendar, occurrence, Session, and capacity foundations. Identity owns Student Profile, Parent User/contact, Guardian Relationship, and the bounded Toppi learner-eligibility read contract. Toppi owns its two Programs, deterministic Level/Stage/Band derivation, Delivery Slots, Enrollment, 12-unit Level Package ledger, effective Placement lineage, and DRAFT successor renewal preparation without importing PINO House commercial persistence. Learning Progress owns stable Student Repertoire Progress, durable Piano Milestone Achievement/correction history, and entitlement-independent learning-history projections. Membership owns durable House Membership plus the PINO House Subscription, Service Unit, Pause, renewal-grace, Specialty Entitlement, and recurring-seat Enrollment spine. Participation owns pre-canonical Registration, canonical Student Booking and dated-reservation authority, expected Student roster projection, Session Participation, Attendance, Student Visit, Classroom Diary, complete PRESENT settlement, and first-attendance identity/Membership orchestration. Member Content composes those authorities with typed Policy Center decisions for Piano library access, bounded Premium grants, and one active targeted Preview per Student and Path without persisting derived access state. Open Studio owns Listing, explicit issuance-Center assignments, immutable one-row-per-right MONTHLY_PATH and BRING_A_FRIEND Pass issuance, RESERVED/CONSUMED/RELEASED Claim lifecycle, Public Acquisition admission, and atomic settlement/reconciliation composition across Participation and Delivery authorities. Piner and consumer transport/UI remain intentionally absent until their authorized slices.

## Boundary rules

- A module must not import another module's persistence adapter.
- A module must not query another module's tables directly unless an accepted ADR explicitly defines that shared transactional boundary.
- Cross-module behavior should be expressed through application/domain contracts and composed at an orchestration boundary.
- Canonical IDs come from Core; external vendor IDs remain mappings, not domain identity.
- New domain ownership or a material boundary change requires architecture documentation and, when it changes an accepted decision, a new ADR that supersedes the old one.

See `../../AGENTS.md`, `../../docs/principles.md`, `../../docs/system-context.md`, and `../../docs/adr/` before changing module boundaries.
