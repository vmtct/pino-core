# Business modules

Business capabilities in `pino-core` live under this directory as modules inside the modular monolith.

Current modules include access control, catalog, center, delivery, identity, media, membership, operating cycle, participation, policy center, and workforce. Catalog and Delivery contain the greenfield Path/Specialty/Syllabus, Learning Space, Running Class topology, calendar, occurrence, Session, and capacity foundations. Identity owns Student Profile, Parent User/contact, and Guardian Relationship. Membership owns durable House Membership plus the Subscription, Service Unit, Pause, renewal-grace, Specialty Entitlement, and recurring-seat Enrollment spine. Participation owns pre-canonical Registration, canonical Student Booking and dated-reservation authority, expected Student roster projection, Session Participation, Attendance, and commercial settlement orchestration. Visit, Classroom Diary, first-attendance promotion, House Membership orchestration, content access, and Open Studio settlement remain intentionally absent until their authorized slices.

## Boundary rules

- A module must not import another module's persistence adapter.
- A module must not query another module's tables directly unless an accepted ADR explicitly defines that shared transactional boundary.
- Cross-module behavior should be expressed through application/domain contracts and composed at an orchestration boundary.
- Canonical IDs come from Core; external vendor IDs remain mappings, not domain identity.
- New domain ownership or a material boundary change requires architecture documentation and, when it changes an accepted decision, a new ADR that supersedes the old one.

See `../../AGENTS.md`, `../../docs/principles.md`, `../../docs/system-context.md`, and `../../docs/adr/` before changing module boundaries.
