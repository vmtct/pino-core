# F1B2B TOS day-of learning transport

`TosLearningControlPlane` is a private Cloudflare Access RPC entrypoint. It resolves the authenticated Access principal, requires an active linked Workforce StaffMember for TOS entry, derives permission scope from the target resource, and delegates mutations to canonical application services. It is not part of the public HTTP router.

## Route matrix

| Surface | Method and route | Permission | Canonical authority |
| --- | --- | --- | --- |
| BOTH | `GET sessions/:sessionId/roster` | `session.roster.view` | `ExpectedRosterService.project` |
| BOTH | `GET sessions/:sessionId/students/:studentId/learning-history` | `student.profile.view` | bounded Attendance, Diary, and Visit projection; Student must be on the projected roster |
| BOTH | `GET sessions/:sessionId/students/:studentId/piano-history` | `student.profile.view` | `PianoProgressService.learningHistory` |
| BOTH | `GET piano/progress/:progressId` | `student.profile.view` | `PianoProgressService.get` plus bounded achievement history |
| BOTH | `GET open-studio/claims/:claimId/summary` | `open_studio.manage` | `OpenStudioClaimSettlementService.getClaimSettlementSummary` |
| BOTH | `POST open-studio/claims/:claimId/cancel` | `open_studio.manage` | `OpenStudioClaimSettlementService.cancelReservation` |
| TOS | `GET sessions/day` | `session.roster.view` | bounded materialized Session discovery for Center/local date |
| TOS | `GET sessions/:sessionId/learning-options` | `session.evidence.submit` | Path-bounded non-archived Syllabus options |
| TOS | `GET sessions/:sessionId/learning-owner` | `session.evidence.submit` | readiness-only `SessionLearningOwnerService.get` |
| BO | `GET sessions` | `session.roster.view` / `session.learning_owner.manage` / `billing.manage` | bounded `SCHEDULED` Session discovery for roster, Learning Owner, and Specialty allocation consumers; permission and stored Center/Path/Running Class scope are enforced per row before the 100-row response limit |
| BO | `GET sessions/:sessionId/learning-owner` | `session.learning_owner.manage` | management projection from `SessionLearningOwnerService.get` |
| BO | `POST sessions/:sessionId/learning-owner` | `session.learning_owner.manage` | `SessionLearningOwnerService.assign` with optimistic version, reasoned handoff, audit, and replay |
| TOS | `GET/POST students/:studentId/visits/open` | `student.arrival.manage` | `StudentVisitService.getOpen/checkInStudent` |
| TOS | `POST visits/:visitId/check-out` | `student.arrival.manage` | `StudentVisitService.checkOutStudent` |
| TOS | `POST visits/:visitId/correct` | `student.arrival.manage` | `StudentVisitService.correctVisit` |
| TOS | `POST registrations/:registrationId/arrival` | `student.arrival.manage` | `RegistrationService.recordArrival` |
| TOS | `POST participation/settle` | `session.participation.manage` + `session.attendance.submit`; PRESENT also `session.evidence.submit` | `ParticipationSettlementService.settle/settleWithDiary` |
| TOS | `POST attendances/:attendanceId/correct` | `session.attendance.submit`; outcome change also `session.evidence.submit` | metadata-only `correctAttendance`, or F1B2B0 `correctAttendanceOutcome` |
| TOS | `POST diaries/:diaryId/correct` | `session.evidence.submit` | `ClassroomDiaryService.correct` |
| TOS | `POST registrations/:registrationId/first-present` | arrival + participation + Attendance + evidence permissions | `FirstAttendancePromotionService.promote` |
| TOS | `POST registrations/:registrationId/no-show` | `session.attendance.submit`; Pass-backed also `open_studio.manage` | `RegistrationService.recordNoShow`, or atomic `OpenStudioClaimSettlementService.recordRegistrationNoShow` |
| TOS | `POST registrations/:registrationId/void-no-show` | `session.attendance.submit`; Pass-backed also `open_studio.manage` | `RegistrationService.voidNoShow`; consumed Claim is not restored |
| TOS | `POST open-studio/claims/:claimId/outcome` | Open Studio + participation + Attendance; PRESENT also evidence | `OpenStudioClaimSettlementService.settleOwnerOutcome` |
| TOS | `POST open-studio/claims/:claimId/registration-present` | Open Studio + arrival + participation + Attendance + evidence | `OpenStudioClaimSettlementService.settleRegistrationPresent` |
| TOS | `POST piano/progress` | `session.evidence.submit` | `PianoProgressService.startRepertoireProgress` |
| TOS | `POST piano/progress/:progressId/resume` or `/stop` | `session.evidence.submit` | `PianoProgressService.resumeRepertoireProgress/stopRepertoireProgress` |
| TOS | `POST piano/progress/:progressId/achievements` | `session.evidence.submit` | `PianoProgressService.achieveMilestone` |
| TOS | `POST piano/achievements/:achievementId/void` | `session.evidence.submit` | `PianoProgressService.voidMilestoneAchievement` |

Session scope is resolved from the stored Session (`Center`, `Path`, and optional Running Class). Registration and Attendance routes resolve their Session before authorization. Open Studio routes resolve Claim → reservation/listing → Session. Piano routes resolve the persisted progress/repertoire Path. Existing Visit routes use the persisted Visit Center; check-in establishes the requested Student + Center context as the Visit resource.

The authenticated Access User is always the mutation actor. Body actor fields are ignored. Session Learning Owner is a canonical Participation-owned relation to one active Workforce StaffMember. Learning Owner assignment/change is BO-only under `session.learning_owner.manage`, receipt-backed, and versioned; change requires a reason and atomically synchronizes any existing Session Diaries. TOS can read the canonical owner only as a readiness fact and cannot assign or change it. Diary payloads no longer choose ownership: Core loads the Session owner, injects it when the caller omits `learningOwnerStaffId`, and accepts a supplied value only as compatibility evidence when it exactly matches canonical authority. Missing, conflicting, and stale owner state fail as `LEARNING_OWNER_NOT_ASSIGNED`, `LEARNING_OWNER_CONFLICT`, and `LEARNING_OWNER_STALE_VERSION`. Piano assessor/operational StaffMember identity remains separate.

Non-Pass Registration no-show, no-show void, and same-status Attendance metadata correction are receipt-backed and replay-safe at their application-command authorities. Exact replays converge without another version change or audit; a reused key with a different command fingerprint conflicts. Outcome-changing Attendance correction remains exclusively under the F1B2B0 coordinated Attendance/Diary authority.

No route exposes raw Participation, Attendance, Diary, Service Unit, Claim consume/release, Student, Guardian, or House Membership creation. The BO Session-cancellation reconciliation remains unchanged. Public Acquisition, Parent/member authentication, member-content/Piner reads, and consumer Open Studio acquisition remain outside this transport.
