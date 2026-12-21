import type { PermissionDefinition } from "./types";

const ALL_SCOPES = ["GLOBAL", "CENTER", "PATH", "RUNNING_CLASS"] as const;
const GLOBAL_ONLY = ["GLOBAL"] as const;
const CATALOG_SCOPES = ["GLOBAL", "CENTER", "PATH"] as const;
const LEARNING_CATALOG_SCOPES = ["GLOBAL", "PATH"] as const;
const PRACTICE_SCOPES = ["GLOBAL", "PATH"] as const;
const CENTER_SCOPES = ["GLOBAL", "CENTER"] as const;
const CENTER_ONLY = ["CENTER"] as const;

export const PERMISSION_REGISTRY = [
  permission("global_tag.association.manage", "global_tag", "Manage Global Tag associations", "Change tags on authorized records through the private Founder control plane.", "mutation", "BO", GLOBAL_ONLY),
  // PAP-2840: private GLOBAL definition admission, no record or UI permission.
  permission("global_tag.definition.view", "global_tag", "View Global Tag definitions", "Read approved global definition metadata through the private Founder control plane.", "read", "BO", GLOBAL_ONLY),
  permission("global_tag.definition.manage", "global_tag", "Manage Global Tag definitions", "Create, update display metadata and archive global definitions through the private Founder control plane; no record access or entitlement.", "mutation", "BO", GLOBAL_ONLY),
  // PAP-1846 / PAP-1705: narrow nickname-only edit; never alias Create or Loadout grant.
  permission("pinoria.self.nickname.manage", "pinoria", "Edit Pinoria Avatar nickname", "Change only a Center-visible active Avatar nickname with CAS and audit.", "mutation", "BO", CENTER_SCOPES),
  permission("pinoria.self.create", "pinoria", "Create canonical Pinoria Self", "Create one Self for an existing eligible Person in the selected BO Center; no automatic Starter or ownership.", "mutation", "BO", CENTER_SCOPES),
  permission("pinoria.self.item.manage", "pinoria", "Manage canonical Self Item ownership", "Grant or revoke canonical published Item ownership to active Self under explicit Center, with CAS, idempotent command receipts and provenance audit.", "mutation", "BO", CENTER_SCOPES),
  permission("pinoria.self.item.view", "pinoria", "View Self Item ownership", "Read canonical SelfId + ItemId ownership and published catalog under a selected Center, without legacy Variant access.", "read", "BO", CENTER_SCOPES),
  permission("pinoria.self.loadout.manage", "pinoria", "Manage canonical Self Loadout", "Save or clear the eight canonical Self Item slots with ownership, eligibility, CAS, idempotency and provenance audit under Center scope.", "mutation", "BO", CENTER_SCOPES),
  permission("pinoria.self.loadout.view", "pinoria", "View canonical Self Loadout", "Read the canonical SelfId + ItemId composition and persisted asset snapshots under a selected Center.", "read", "BO", CENTER_SCOPES),
  permission("pinoria.avatar.directory.view", "pinoria", "View Pinoria Self Directory", "Read Person/Self Directory with GLOBAL or documented CENTER eligibility, failing closed for unassigned subjects.", "read", "BO", CENTER_SCOPES),
  permission("team.bo.access", "team", "Back Office access", "Enter the PINO Team Back Office surface. Feature actions still require their own permission.", "read", "BO", ALL_SCOPES),
  permission("bo.operations.view", "bo", "View BO operations", "View the Founder operational read plane across canonical Catalog and Delivery data.", "read", "BO", GLOBAL_ONLY),
  permission("bo.shared_view.manage", "bo", "Manage shared BO table views", "Create, rename, reorder, update and delete module-wide shared Table view definitions. Requires domain read permission too.", "mutation", "BO", GLOBAL_ONLY),
  permission("content.web.view", "content", "View public web content", "View registered public-web editorial slots, drafts, and publication history.", "read", "BO", GLOBAL_ONLY),
  permission("content.web.edit", "content", "Edit public web content", "Save private drafts for source-registered public-web editorial slots.", "mutation", "BO", GLOBAL_ONLY),
  permission("content.web.publish", "content", "Publish public web content", "Publish a registered public-web editorial slot.", "mutation", "BO", GLOBAL_ONLY),
  permission("content.web.rollback", "content", "Rollback public web content", "Create a new publication from an earlier public-web editorial revision.", "mutation", "BO", GLOBAL_ONLY),
  permission("content.web.media.manage", "content", "Manage public web media", "Associate canonical PUBLIC image assets with registered public-web editorial slots.", "mutation", "BO", GLOBAL_ONLY),
  permission("toppi.enrollment.view", "toppi", "View Toppi enrollments", "View eligible learners, Toppi enrollments, Level packages, placements, Delivery Slots, and renewal projections within Center scope.", "read", "BO", CENTER_SCOPES),
  permission("toppi.enrollment.manage", "toppi", "Manage Toppi enrollments", "Create and activate Toppi enrollments, manage placements, and prepare deterministic successor renewals within Center scope.", "mutation", "BO", CENTER_SCOPES),
  permission("toppi.attendance.view", "toppi", "View Toppi attendance", "View Toppi day-of Sessions and bounded learner rosters within Center scope.", "read", "TOS", CENTER_SCOPES),
  permission("toppi.attendance.manage", "toppi", "Manage Toppi attendance", "Materialize Toppi day-of Sessions and record or correct Toppi Attendance within Center scope.", "mutation", "TOS", CENTER_SCOPES),

  permission("access.user.view", "access", "View users", "View canonical access users and their assignments.", "read", "BO", ALL_SCOPES),
  permission("access.user.manage", "access", "Manage users", "Activate or suspend canonical access users.", "mutation", "BO", GLOBAL_ONLY),
  permission("access.staff_password.reset", "access", "Reset Staff password", "Rotate a Staff local password to a Core-generated temporary password and require password change.", "mutation", "BO", GLOBAL_ONLY),
  permission("access.role.view", "access", "View roles", "View access roles and permission membership.", "read", "BO", ALL_SCOPES),
  permission("access.role.create", "access", "Create roles", "Create configurable custom roles.", "mutation", "BO", ALL_SCOPES),
  permission("access.role.edit", "access", "Edit roles", "Edit configurable custom roles and permission membership.", "mutation", "BO", ALL_SCOPES),
  permission("access.role.archive", "access", "Archive roles", "Archive configurable custom roles.", "mutation", "BO", ALL_SCOPES),
  permission("access.role.assign", "access", "Assign roles", "Assign or remove roles for canonical users.", "mutation", "BO", ALL_SCOPES),
  permission("access.audit.view", "access", "View access audit", "View privileged access administration history.", "read", "BO", ALL_SCOPES),
  permission("access.support.impersonate", "access", "Debug as Staff", "Start a short-lived governed support session as an active non-BO Staff identity.", "mutation", "BO", GLOBAL_ONLY),

  // PAP-2146 / MT-GUEST: primitive identity profile, independently authorized under a selected Center.
  permission("identity.person.ho_view", "identity", "View HO Person Directory", "Read canonical Person identity links and Avatar status through actual Founder HO only.", "read", "BO", GLOBAL_ONLY),
  permission("identity.mytime_guest.view", "identity", "View MyTime Guests", "Read Guest profiles in an explicitly authorized Center.", "read", "BO", CENTER_SCOPES),
  permission("identity.mytime_guest.create", "identity", "Create MyTime Guest", "Create one canonical Person-linked Guest in the selected Center with atomic audit and replay.", "mutation", "BO", CENTER_SCOPES),
  permission("identity.mytime_guest.edit", "identity", "Edit MyTime Guest", "Patch Guest descriptive fields in the selected Center with CAS and audit, without changing identity or Center.", "mutation", "BO", CENTER_SCOPES),
  permission("identity.parent_directory.view", "identity", "View Parent Directory", "Read the authorized Parent Directory and contact display in an explicitly selected Center; does not modify Guardian links or credentials.", "read", "BO", CENTER_SCOPES),
  // PAP-2211: account lifecycle is separate from PIN issue/reset and credential provisioning.
  permission("identity.person_account.view", "identity", "View Person Accounts", "Read Person-linked Piner account lifecycle, actor roles and login-readiness flags in an authorized Center.", "read", "BO", CENTER_SCOPES),
  permission("identity.person_account.create", "identity", "Create Person Account", "Create an ACTIVE Piner account for an explicitly Person-linked eligible Student, Parent or Guest in the selected Center; does not issue credentials or sessions.", "mutation", "BO", CENTER_SCOPES),
  // PAP-1304: creating an unlinked canonical Parent is not Student Intake and does not grant Center visibility.
  permission("identity.parent.create", "identity", "Create Parent", "Create a canonical unlinked Parent identity with audited, replay-safe contacts from an explicitly authorized BO Center; does not establish Center ownership or a Guardian link.", "mutation", "BO", CENTER_SCOPES),
  // PAP-1763 / SCH-PARENTS-GUARDIANS FSG5: separate narrow name-only writer; never reuse Create grant.
  permission("identity.parent.edit", "identity", "Edit Parent name", "Rename an existing Center-visible Parent with CAS and atomic audit; no status, contacts, Center, or Guardian writes.", "mutation", "BO", CENTER_SCOPES),
  // PAP-2043 / PLT-ATTR: owning-domain sidecar action, never a native identity or contact mutation.
  permission("identity.parent_custom_attribute.manage", "identity", "Manage Parent custom attribute values", "Update only typed sidecar values of an eligible Parent in the explicitly authorized active selected Center, with separate native read authority, CAS and audit.", "mutation", "BO", CENTER_ONLY),
  // PAP-1768 / SCH-PARENTS-GUARDIANS: separate Center-only grant; no Manager GLOBAL shortcut or implicit role assignment.
  permission("identity.parent.center_membership.edit", "identity", "Edit Parent Center affiliations", "Differential direct Parent Center affiliation edit with effective per-Center write grants, CAS and redacted atomic audit; inherited Student/Guardian affiliations are immutable.", "mutation", "BO", CENTER_ONLY),
  permission("identity.staging_affiliation_fixture.manage", "identity", "Staging QA Center affiliation fixture", "Create a single synthetic intake-owned Student Center affiliation in Staging only with explicit Center grant; never mutate real Student history or subscriptions.", "mutation", "BO", CENTER_ONLY),
  permission("identity.parent_pin.manage", "identity", "Manage Parent PIN", "Issue or reset a temporary Parent PIN through the governed staff control plane.", "mutation", "BO", GLOBAL_ONLY),
  // PAP-1885 / Epic PAP-1832: distinct first-issue only Center right, never legacy reset or global write.
  permission("identity.afterschool_pin.issue", "identity", "Issue Afterschool Parent PIN", "Create one Parent-linked Afterschool credential only for an independently authorized selected BO Center.", "mutation", "BO", CENTER_ONLY),
  permission("identity.afterschool_pin.reset", "identity", "Reset Afterschool Parent PIN", "Replace an existing Afterschool credential in an authorized BO Center and revoke prior sessions.", "mutation", "BO", CENTER_ONLY),

  permission("workforce.plan.view", "workforce", "View workforce plans", "View workforce planning state.", "read", "BO", ALL_SCOPES),
  permission("payroll.extra_time.review.view", "payroll", "View extra-time reviews", "Read authorized Center staff extra-time requests, decision reasons and amounts in BO.", "read", "BO", CENTER_SCOPES),
  permission("payroll.extra_time.review.manage", "payroll", "Review extra-time requests", "Approve full or partial, or reject staff extra-time requests, creating immutable financial decision facts.", "mutation", "BO", CENTER_SCOPES),
  permission("payroll.daily.view", "payroll", "View daily payroll", "Read private staff payroll calculations and authorized Center daily amounts.", "read", "BO", CENTER_SCOPES),
  permission("payroll.daily.manage", "payroll", "Correct daily payroll", "Append reasoned staff daily payroll manual overrides without changing Timekeeping truth.", "mutation", "BO", CENTER_SCOPES),
  permission("payroll.period.view", "payroll", "View payroll periods", "Read sensitive pay period definitions for an authorized Center.", "read", "BO", CENTER_SCOPES),
  permission("payroll.period.manage", "payroll", "Manage payroll periods", "Create or update manual pay periods within an authorized Center; no settlement or payment authority.", "mutation", "BO", CENTER_SCOPES),
  permission("payroll.settlement.view", "payroll", "View private payroll settlements", "Read finalized staff pay period snapshots and payment acknowledgements in authorized Center.", "read", "BO", CENTER_SCOPES),
  permission("payroll.settlement.manage", "payroll", "Finalize individual staff payroll", "Create immutable reviewed per-Staff settlement and lock related payroll inputs.", "mutation", "BO", CENTER_SCOPES),
  permission("payroll.settlement.mark_paid", "payroll", "Record payment acknowledgement", "Append an audited Paid receipt for a finalized Staff settlement without initiating a bank transfer.", "mutation", "BO", CENTER_SCOPES),
  permission("staff.timekeeping.view", "staff", "View staff timekeeping", "View canonical staff TimekeepingSession attendance within authorized Center scope.", "read", "BO", CENTER_SCOPES),
  permission("staff.timekeeping.photo.view", "staff", "View staff check-in evidence", "Read bounded check-in receipt metadata and audited private check-in images in an explicitly authorized Center.", "read", "BO", CENTER_ONLY),
  permission("staff.timekeeping.correct", "staff", "Correct staff timekeeping", "Append bounded manager corrections or resolve missed checkout for canonical TimekeepingSession attendance within authorized Center scope.", "mutation", "BO", CENTER_SCOPES),
  permission("workforce.plan.edit", "workforce", "Edit workforce plans", "Edit workforce planning state within assigned scope.", "mutation", "BO", ALL_SCOPES),
  permission("workforce.availability.registration.manage", "workforce", "Manage Staff registration flag", "Open or close Staff registration on an existing authorized Center Shift Plan; separate from retired availability policy windows.", "mutation", "BO", CENTER_SCOPES),
  permission("workforce.plan.publish", "workforce", "Publish workforce plans", "Publish workforce plans within assigned scope.", "mutation", "BO", ALL_SCOPES),
  permission("workforce.assignment.assign", "workforce", "Assign workforce", "Create or change workforce assignments.", "mutation", "BO", ALL_SCOPES),
  permission("workforce.shift_template.manage", "workforce", "Manage shift templates", "Create and activate or deactivate operational Shift Templates.", "mutation", "BO", ALL_SCOPES),
  // PAP-1235: Founder HO-only authority; Core BO is transport identity, not Manager delegation.
  permission("workforce.shift_template.ho_manage", "workforce", "Manage HO Shift Templates", "Manage canonical Shift Templates across Centers from Founder-authorized HO only.", "mutation", "BO", GLOBAL_ONLY),
  permission("workforce.policy.manage", "workforce", "Manage workforce policy", "Manage canonical Workforce policy through the approved policy boundary.", "mutation", "BO", GLOBAL_ONLY),
  permission("workforce.policy.manage_center", "workforce", "Manage Center workforce policy", "Manage canonical Workforce policy overrides for an authorized Center.", "mutation", "BO", CENTER_SCOPES),
  permission("workforce.availability.lock", "workforce", "Lock staff availability", "Manually lock Staff availability for an authorized Center and TermWeek.", "mutation", "BO", CENTER_SCOPES),
  permission("workforce.availability.reopen", "workforce", "Reopen staff availability", "Temporarily reopen Staff availability for an authorized Center and TermWeek.", "mutation", "BO", CENTER_SCOPES),
  permission("workforce.plan.reopen", "workforce", "Reopen workforce plan", "Temporarily reopen a published Workforce week for an authorized Center.", "mutation", "BO", CENTER_SCOPES),
  permission("workforce.duty_exception.view", "workforce", "View duty exceptions", "View staff checkout exception requests within authorized Center scope.", "read", "BO", CENTER_SCOPES),
  permission("workforce.duty_exception.approve", "workforce", "Approve duty exceptions", "Approve an exact staff checkout exception after fresh credential verification within authorized Center scope.", "mutation", "BO", CENTER_SCOPES),
  permission("workforce.training.view_self", "workforce", "View own training", "View assigned internal training and qualification state for the authenticated StaffMember.", "read", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),
  permission("workforce.training.progress_self", "workforce", "Progress own training", "Record own lesson completion and assessment attempts for assigned internal training.", "mutation", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),
  permission("workforce.training.view", "workforce", "View internal training", "View Staff internal training catalog, assignments, progress, sign-off and qualification state.", "read", "BO", ALL_SCOPES),
  permission("workforce.training.manage", "workforce", "Manage internal training", "Author, publish and assign Staff internal training modules.", "mutation", "BO", ALL_SCOPES),
  permission("workforce.training.signoff", "workforce", "Sign off internal training", "Confirm supervised Staff training completion and resulting qualification.", "mutation", "BO", ALL_SCOPES),

  // PAP-2004 / PAP-2008. Staff registration Center-specific review; no entitlement to global Access management.
  permission("staff.registration.view", "staff", "View Center Staff registration", "Read pending registration routing and minimal applicant projection within an explicitly authorized Center.", "read", "BO", CENTER_ONLY),
  permission("staff.registration.review", "staff", "Review Center Staff registration", "Review an applicant routed to the selected Center; no general Access administration.", "mutation", "BO", CENTER_ONLY),
  permission("staff.record.view", "staff", "View staff records", "View an authorized staff operational record.", "read", "BO", ALL_SCOPES),
  permission("staff.record.private.view", "staff", "View private staff data", "Read protected Staff identity and bank data, CCCD documents and authorized compensation records under existing subject and scope guards; does not grant mutation or general payroll access.", "read", "BO", CENTER_SCOPES),
  permission("staff.record.create", "staff", "Create staff records", "Create a native canonical StaffMember record.", "mutation", "BO", ALL_SCOPES),
  permission("staff.record.update", "staff", "Update staff records", "Update authorized staff operational and profile fields.", "mutation", "BO", ALL_SCOPES),
  permission("staff.compensation.manage", "staff", "Manage Staff compensation", "Manage HO-owned effective-dated private Staff wage rates; distinct from generic Staff record mutation or BO payroll settlement.", "mutation", "BO", CENTER_SCOPES),
  permission("staff.record.status.manage", "staff", "Manage staff status", "Activate or deactivate a canonical StaffMember.", "mutation", "BO", ALL_SCOPES),

  permission("workforce.availability.submit", "workforce", "Submit availability", "Submit own workforce availability.", "mutation", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),
  permission("workforce.preference.submit", "workforce", "Submit preference", "Submit own workforce preferences.", "mutation", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),
  permission("workforce.absence.report", "workforce", "Report absence", "Report own workforce absence.", "mutation", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),
  permission("payroll.income.view_own", "payroll", "View own income", "Read only the authenticated Staff own pay-period income and immutable settlement history for an authorized Center.", "read", "TOS", CENTER_SCOPES, "SELF_STAFF_ONLY"),
  permission("payroll.extra_time.view_own", "payroll", "View own extra-time requests", "Read only the authenticated Staff extra-time request history for authorized Center.", "read", "TOS", CENTER_SCOPES, "SELF_STAFF_ONLY"),
  permission("payroll.extra_time.request", "payroll", "Request extra paid time", "Create a reasoned extra-time request for one authenticated Staff shift; no salary is added automatically.", "mutation", "TOS", CENTER_SCOPES, "SELF_STAFF_ONLY"),
  permission("workforce.support.request", "workforce", "Request workforce support", "Request support for own workforce context.", "mutation", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),

  permission("workforce.reception.intake.submit_self", "workforce", "Record a reception inquiry", "Record consented customer interest during an assigned Front Desk shift at the selected Center.", "mutation", "TOS", CENTER_ONLY, "SELF_STAFF_ONLY"),
  permission("workforce.reception.intake.lookup_self", "workforce", "Look up a reception contact", "Resolve a consented masked contact during an assigned Front Desk shift at the selected Center.", "read", "TOS", CENTER_ONLY, "SELF_STAFF_ONLY"),
  permission("workforce.reception.ready.view_self", "workforce", "View own reception readiness", "Read the opening receipt for an authorized own Front Desk slot.", "read", "TOS", CENTER_ONLY, "SELF_STAFF_ONLY"),
  permission("workforce.reception.ready.confirm_self", "workforce", "Confirm reception readiness", "Confirm the assigned own Front Desk slot with private setup evidence, not timekeeping.", "mutation", "TOS", CENTER_ONLY, "SELF_STAFF_ONLY"),
  permission("workforce.reception.ready.append_self", "workforce", "Append own reception setup", "Append evidence to an authorized own Front Desk READY receipt, not timekeeping.", "mutation", "TOS", CENTER_ONLY, "SELF_STAFF_ONLY"),
  permission("workforce.reception.bypass.enter_self", "workforce", "Enter reception without opening", "Record an explicit own Front Desk entry audit in an authorized Center without marking READY.", "mutation", "TOS", CENTER_ONLY, "SELF_STAFF_ONLY"),
  permission("workforce.reception.bypass.history_self", "workforce", "View own reception bypass outcome", "Read the exact historical own attempt receipt in an authorized Center without granting current entry.", "read", "TOS", CENTER_ONLY, "SELF_STAFF_ONLY"),
  permission("workforce.reception.bypass.seal_self", "workforce", "Cancel unresolved own reception attempt", "Explicitly close an unresolved own attempt without recording entry or READY in an authorized Center.", "mutation", "TOS", CENTER_ONLY, "SELF_STAFF_ONLY"),
  permission("delivery.class_opening.view_self", "delivery", "View own class opening", "Read verified opening and evidence for an assigned own class occurrence.", "read", "TOS", CENTER_SCOPES, "SELF_STAFF_ONLY"),
  permission("delivery.class_opening.confirm_self", "delivery", "Confirm own class opening", "Commit one assigned class opening with private initial photo.", "mutation", "TOS", CENTER_SCOPES, "SELF_STAFF_ONLY"),
  permission("delivery.class_opening.append_self", "delivery", "Append own class opening photo", "Append a private correction round to an existing assigned class opening.", "mutation", "TOS", CENTER_SCOPES, "SELF_STAFF_ONLY"),
  permission("delivery.opening_evidence.view", "delivery", "View opening evidence", "Read verified opening evidence within authorized Center.", "read", "BO", CENTER_SCOPES),
  permission("delivery.opening_evidence.review", "delivery", "Review opening evidence", "Approve or reject latest pending evidence in authorized Center.", "mutation", "BO", CENTER_SCOPES),
  // PAP-2439 / PAP-761: distinct private Founder catalog and Center-scoped class assignment.
  permission("delivery.checklist.ho_view", "delivery", "View HO Checklist catalog", "Read Checklist catalog in the dedicated authenticated Founder HO control plane.", "read", "BO", GLOBAL_ONLY),
  permission("delivery.checklist.ho_manage", "delivery", "Manage HO Checklist catalog", "Create and revise Checklist definitions in the dedicated authenticated Founder HO control plane.", "mutation", "BO", GLOBAL_ONLY),
  permission("delivery.class_checklist.view", "delivery", "View Running Class checklist", "Read checklist requirements for a Running Class in an explicitly authorized Center.", "read", "BO", CENTER_ONLY),
  permission("delivery.class_checklist.manage", "delivery", "Manage Running Class checklist", "Revise ordered checklist requirements for a Running Class in an explicitly authorized Center.", "mutation", "BO", CENTER_ONLY),
  permission("staff.schedule.view_self", "staff", "View own schedule", "View the authenticated staff member's current compatibility schedule.", "read", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),
  permission("staff.profile.view_self", "staff", "View own profile", "View the authenticated staff member's operational profile.", "read", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),
  permission("staff.profile.update_self", "staff", "Update own profile", "Update allowed fields on the authenticated staff member's operational profile.", "mutation", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),
  permission("staff.timekeeping.view_self", "staff", "View own timekeeping", "View the authenticated staff member's timekeeping history.", "read", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),
  permission("staff.timekeeping.record_self", "staff", "Record own timekeeping", "Record check-in or check-out for the authenticated staff member.", "mutation", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),

  permission("session.attendance.submit", "session", "Submit attendance", "Submit attendance for an authorized operational session context.", "mutation", "TOS", ALL_SCOPES),
  permission("session.evidence.submit", "session", "Submit evidence", "Submit learning evidence for an authorized operational session context.", "mutation", "TOS", ALL_SCOPES),
  permission("session.learning_owner.manage", "session", "Manage session Learning Owner", "Assign or change the canonical Learning Owner for an authorized Session through Back Office.", "mutation", "BO", ALL_SCOPES),
  permission("learning.diary.global.view", "learning", "View all Center Classroom Diaries", "Founder-only HO private control-plane GLOBAL read of canonical Classroom Diary notes and protected evidence; never a BO/TOS surface entitlement.", "read", "BO", GLOBAL_ONLY),
  permission("session.roster.view", "session", "View session roster", "View bounded expected and resolved rosters in an authorized operational or management context.", "read", "BOTH", ALL_SCOPES),
  permission("tv.view", "tv", "View TVs", "View code-provisioned TV definitions and registered display devices within authorized scope.", "read", "BOTH", CENTER_SCOPES),
  permission("tv.launch", "tv", "Launch TVs", "Launch a bounded TV runtime session for an authorized Global or Center TV definition.", "mutation", "TOS", CENTER_SCOPES),
  permission("pinoria.presentation.view", "pinoria", "View Pinoria presentation queue", "Inspect a Center-scoped active presentation and bounded queue as an authorized TOS operator without claiming or executing domain events.", "read", "TOS", CENTER_SCOPES),
  permission("pinoria.presentation.control", "pinoria", "Control Pinoria presentations", "Issue authorized Center-scoped presentation replay, return-to-Ambient and close commands without executing domain effects.", "mutation", "TOS", CENTER_SCOPES),
  permission("tv.manage", "tv", "Manage TV devices", "Register and manage physical display devices and their default TV within authorized scope.", "mutation", "BO", CENTER_SCOPES),
  permission("pinoria.tv.config.view", "pinoria", "View Pinoria TV configuration", "Inspect private TV spatial configuration revisions and active version in authorized scope.", "read", "BO", CENTER_SCOPES),
  permission("pinoria.tv.config.manage", "pinoria", "Edit Pinoria TV configuration", "Save private drafts of spatial TV configuration without publishing.", "mutation", "BO", CENTER_SCOPES),
  // PAP-1751 / PNR-TV: separate metadata actions; neither grants physical Display or published Viewer.
  permission("pinoria.tv.visibility.manage", "pinoria", "Manage logical TV visibility", "Founder HO-only CAS edit of TV name, visibility scope and active Center assignments.", "mutation", "BO", CENTER_SCOPES),
  permission("pinoria.tv.visibility.list", "pinoria", "List visible logical TVs", "Authenticated Staff TOS Center-scoped metadata only, without Policy config, Player or Display.", "read", "TOS", CENTER_SCOPES),
  // PAP-1650 / PNR-TV: dedicated published-only Center permission; not a physical TV, private config or role grant.
  permission("pinoria.tv.published.view", "pinoria", "View published logical TV Policy", "Read only the active published projection Policy for an explicitly authorized TOS Staff Center, without drafts, private data, Device or Viewer session.", "read", "TOS", CENTER_ONLY),
  // PAP-2768 / PNR-TV: Station mutation only, independent from BO Manual and TV reads.
  permission("pinoria.student_house.gift.resolve", "pinoria", "Resolve Student House Gift", "Accept one free eligible Item or Skip for an exact open learner Visit, under an authorized active TOS Staff Center. No BO inventory, PLS or TV mutation authority.", "mutation", "TOS", CENTER_ONLY),
  // PAP-2041 / PNR-TV: supplemental display-only permission, never a role grant.
  permission("pinoria.tv.dressing.view", "pinoria", "View Dressing Avatar suggestions", "Read up to three unowned published renderable Items for the current learner Visit on an authorized logical TV Center.", "read", "TOS", CENTER_ONLY),
  permission("pinoria.tv.config.publish", "pinoria", "Publish Pinoria TV configuration", "Publish or revert validated TV configuration by optimistic revision in authorized scope.", "mutation", "BO", CENTER_SCOPES),
  permission("student.arrival.manage", "student", "Manage student arrival", "Check canonical Students into and out of a Center Visit context.", "mutation", "TOS", ALL_SCOPES),
  // PAP-1574: separate Person-bound adult Guest House Visit; no Student/PLS or default role grant.
  permission("pinoria.guest_house_visit.view", "pinoria", "View adult Guest House Visits", "Search and read verified adult Guest House Visit state in an explicitly authorized active Center.", "read", "TOS", CENTER_ONLY),
  permission("pinoria.guest_house_visit.manage", "pinoria", "Manage adult Guest House Visits", "Record or replay an authorized adult Guest House check-in or verified adult checkout with current Center, CAS and atomic audit.", "mutation", "TOS", CENTER_ONLY),
  // PAP-2104/PAP-2092 — Founder-scoped F3 admission. HO uses the private BO transport convention, never a public BO route.
  permission("pinoria.wish.config.view", "pinoria", "View PLS Wish configuration", "Private Founder HO read of global versioned Wish policy and banner configuration.", "read", "BO", GLOBAL_ONLY),
  permission("pinoria.wish.config.manage", "pinoria", "Manage PLS Wish configuration", "Private Founder HO draft, publish and retire of versioned Wish policy and banner configuration with CAS and audit.", "mutation", "BO", GLOBAL_ONLY),
  permission("pinoria.wish_event.view", "pinoria", "View PLS Wish events", "Read immutable PLS Wish events only within authorized selected Center and learner scope.", "read", "BO", CENTER_SCOPES),
  permission("pinoria.wish_event.invalidate", "pinoria", "Invalidate PLS Wish event", "Append a safe audited PLS refund and attributable grant reversal within authorized selected Center; no hard delete.", "mutation", "BO", CENTER_SCOPES),
  permission("pinoria.wish.view", "pinoria", "View Pinoria Wish", "View active Wish banners, learner Wish state, Energy Seed availability, and bounded Wish history within Center scope.", "read", "TOS", CENTER_SCOPES),
  permission("pinoria.wish.draw", "pinoria", "Draw Pinoria Wish", "Commit an earned-currency Pinoria Wish draw for an authorized learner within Center scope.", "mutation", "TOS", CENTER_SCOPES),
  permission("pinoria.shop.view", "pinoria", "View Pinoria Shop offers", "View active earned-PLS shop offers for an authorized learner within Center scope.", "read", "TOS", CENTER_SCOPES),
  permission("pinoria.shop.purchase", "pinoria", "Purchase Pinoria Shop item", "Spend earned PLS on an active shop offer for an authorized learner during an active Center Visit; this is separate from wardrobe management.", "mutation", "TOS", CENTER_SCOPES),
  permission("pinoria.wardrobe.view", "pinoria", "View Pinoria Wardrobe", "View learner-owned wearable variants and the current eight-slot Pinoria loadout within Center scope.", "read", "TOS", CENTER_SCOPES),
  permission("pinoria.wardrobe.manage", "pinoria", "Manage Pinoria Wardrobe", "Apply an owned and slot-compatible Pinoria loadout for an authorized learner within Center scope.", "mutation", "TOS", CENTER_SCOPES),
  permission("pinoria.wardrobe.grant", "pinoria", "Grant Pinoria Wardrobe item", "Grant one bounded MVP wearable variant with explicit provenance for an authorized learner within Center scope.", "mutation", "TOS", CENTER_SCOPES),
  permission("pinoria.effect.catalog.view", "pinoria", "View Pinoria Effect catalog", "View code-defined Pinoria Effect identity, implementation version, capabilities, and read-only behavior documentation.", "read", "BO", GLOBAL_ONLY),
  permission("pinoria.item.view", "pinoria", "View Pinoria Items", "HO-only private RPC view of Item definitions and immutable revisions; no BO route.", "read", "BO", GLOBAL_ONLY),
  permission("pinoria.item.manage", "pinoria", "Manage Pinoria Items", "HO-only private RPC mutation of global Item definitions and assets; no BO route. GLOBAL only.", "mutation", "BO", GLOBAL_ONLY),
  permission("pinoria.ward.catalog.view", "pinoria", "View Ward catalog", "View canonical Pinoria wearable items, variants, render metadata, lifecycle, and downstream usage.", "read", "BO", CENTER_SCOPES),
  permission("pinoria.ward.catalog.manage", "pinoria", "Manage Ward catalog", "Create and edit draft Pinoria wearable items and variants.", "mutation", "BO", GLOBAL_ONLY),
  permission("pinoria.ward.catalog.publish", "pinoria", "Publish Ward catalog", "Activate or archive canonical Pinoria wearable items and variants after validation.", "mutation", "BO", GLOBAL_ONLY),
  permission("pinoria.ward.set.view", "pinoria", "View Ward sets", "View canonical Ward set membership and synthesized WEBM references.", "read", "BO", GLOBAL_ONLY),
  permission("pinoria.ward.set.manage", "pinoria", "Manage Ward sets", "Create and edit draft Ward sets and their member variant references.", "mutation", "BO", GLOBAL_ONLY),
  permission("pinoria.ward.set.publish", "pinoria", "Publish Ward sets", "Activate or archive Ward sets after active-member validation; WEBM is optional presentation media.", "mutation", "BO", GLOBAL_ONLY),
  permission("pinoria.ward.learner.view", "pinoria", "View learner Wardrobe", "View learner-owned Ward variants, eight-slot loadout, and canonical render projection.", "read", "BO", GLOBAL_ONLY),
  permission("pinoria.ward.learner.manage", "pinoria", "Manage learner Wardrobe", "Apply owned slot-compatible eight-slot loadouts and explicit unequip changes.", "mutation", "BO", GLOBAL_ONLY),
  permission("pinoria.ward.learner.grant", "pinoria", "Manage learner Ward ownership", "Grant or revoke authorized Ward variant ownership with provenance and audit evidence.", "mutation", "BO", GLOBAL_ONLY),
  permission("pinoria.world.view", "pinoria", "View Pinoria World", "View canonical Pinoria World definitions, Scenes, layers, and learner WorldInstance state.", "read", "BO", GLOBAL_ONLY),
  permission("pinoria.world.manage", "pinoria", "Manage Pinoria World", "Create and edit Pinoria World definitions, Scenes, and media/Character layer placement.", "mutation", "BO", GLOBAL_ONLY),
  permission("pinoria.world.delete", "pinoria", "Delete Pinoria World", "Hard-delete Pinoria World definitions, Scenes, or media layers through explicit destructive controls.", "mutation", "BO", GLOBAL_ONLY),
  permission("pinoria.world.instance.view", "pinoria", "View learner WorldInstances", "View learner WorldInstances and exact runtime projection including current canonical Character.", "read", "BO", GLOBAL_ONLY),
  permission("pinoria.world.instance.grant", "pinoria", "Grant learner WorldInstance", "Grant a World definition as a new independent WorldInstance to a learner.", "mutation", "BO", GLOBAL_ONLY),
  permission("pinoria.world.instance.configure", "pinoria", "Configure learner WorldInstance", "Manually enable Scene access and unlock or relock media layers on a learner WorldInstance.", "mutation", "BO", GLOBAL_ONLY),
  permission("pinoria.world.instance.set_live", "pinoria", "Set learner LIVE WorldInstance", "Atomically choose the learner WorldInstance used as the current LIVE World.", "mutation", "BO", GLOBAL_ONLY),
  permission("pinoria.world.instance.revoke", "pinoria", "Revoke learner WorldInstance", "Revoke or reactivate a learner WorldInstance while preserving its historical state.", "mutation", "BO", GLOBAL_ONLY),
  permission("pinoria.world.instance.delete", "pinoria", "Delete learner WorldInstance", "Hard-delete a learner WorldInstance through an explicit destructive control.", "mutation", "BO", GLOBAL_ONLY),
  // PAP-2160: source identities only; selected Center, independent World actions, no default grants.
  permission("pinoria.world.avatar.view", "pinoria", "View Avatar WorldInstances", "Read World management state for an eligible Avatar in the authorized selected Center.", "read", "BO", CENTER_ONLY),
  permission("pinoria.world.avatar.grant", "pinoria", "Grant Avatar WorldInstance", "Grant an active World to an eligible Avatar in the authorized selected Center.", "mutation", "BO", CENTER_ONLY),
  permission("pinoria.world.avatar.configure", "pinoria", "Configure Avatar WorldInstance", "Change Scene and Layer access for an eligible Avatar in the authorized selected Center.", "mutation", "BO", CENTER_ONLY),
  permission("pinoria.world.avatar.set_live", "pinoria", "Set Avatar LIVE WorldInstance", "Select the LIVE WorldInstance for an eligible Avatar in the authorized selected Center.", "mutation", "BO", CENTER_ONLY),
  permission("pinoria.garden.view", "pinoria", "View Sky Garden", "Read learner gardens and activity windows in the authorized selected Center.", "read", "BO", CENTER_ONLY),
  permission("pinoria.garden.initialize", "pinoria", "Initialize Sky Garden", "Initialize an eligible learner garden in the authorized selected Center.", "mutation", "BO", CENTER_ONLY),
  permission("pinoria.garden.grant", "pinoria", "Grant Sky Garden inventory", "Grant inventory to an eligible learner garden in the authorized selected Center.", "mutation", "BO", CENTER_ONLY),
  permission("pinoria.garden.unlock", "pinoria", "Unlock Sky Garden capacity", "Unlock garden lanes and planting slots in the authorized selected Center.", "mutation", "BO", CENTER_ONLY),
  permission("pinoria.garden.window", "pinoria", "Manage Sky Garden activity windows", "Manage allowed activities and time windows in the authorized selected Center.", "mutation", "BO", CENTER_ONLY),
  permission("pinoria.garden.execute", "pinoria", "Execute Sky Garden activities", "Perform allowed activities for an assigned learner during an active Garden window in the selected Center.", "mutation", "TOS", CENTER_ONLY),
  permission("pinoria.onboarding.manage", "pinoria", "Manage Pinoria onboarding", "Enable reusable Starter Sets and grant or revoke one-time Pinoria onboarding ceremony authority within Global or authorized Center scope.", "mutation", "BO", CENTER_SCOPES),
  permission("pinoria.onboarding.run", "pinoria", "Run Pinoria onboarding", "Run one granted Pinoria onboarding ceremony for a present Pinoria Self within authorized Center scope.", "mutation", "TOS", CENTER_ONLY),
  permission("pinoria.activity.view", "pinoria", "View Pinoria activities", "View Core-projected Pinoria activities and eligibility for an authorized learner within Center scope.", "read", "TOS", CENTER_SCOPES),
  permission("pinoria.companion.hatch", "pinoria", "Hatch Pinoria Companion", "Commit a ready Egg hatch for an authorized learner within Center scope.", "mutation", "TOS", CENTER_SCOPES),
  permission("pinoria.companion.ritual", "pinoria", "Advance Pinoria Companion materialization", "Commit a ready Companion materialization ritual for an authorized learner within Center scope.", "mutation", "TOS", CENTER_SCOPES),
  permission("pinoria.reward.grant", "pinoria", "Grant Pinoria reward", "Grant evidence-backed Pinoria Fruit for an authorized learner within Center scope.", "mutation", "TOS", CENTER_SCOPES),
  permission("pinoria.competency.award", "pinoria", "Award Pinoria competency", "Award an evidence-backed Pinoria competency credential for an authorized learner within Center scope.", "mutation", "TOS", CENTER_SCOPES),
  permission("pinoria.companion.feed", "pinoria", "Feed Pinoria Companion", "Consume learner-owned Fruit to feed one selected Companion within Center scope.", "mutation", "BOTH", CENTER_SCOPES),
  permission("student.profile.view", "student", "View student profile", "View the permitted student learning profile context.", "read", "BOTH", ALL_SCOPES),
  permission("student.visit.view", "student", "View student visits", "Read physical Visit intervals and bounded provenance within the selected Center.", "read", "BO", CENTER_SCOPES),
  permission("student.visit.manage", "student", "Manage student visits", "Check out or correct the same canonical Visit with reason, version and audit within the selected Center.", "mutation", "BO", CENTER_SCOPES),
  permission("student.mission_assignment.execute", "student", "Execute TOS student Mission assignments", "Explicit Staff Teacher authority to create, edit and cancel assignments for an authorized Center and server-verified classroom roster. No automatic Staff or TA grant.", "mutation", "TOS", CENTER_ONLY),
  permission("student.mission_assignment.view", "student", "View student Mission assignments", "Read canonical Student Mission Assignments within an authorized Center.", "read", "BO", CENTER_SCOPES),
  permission("student.mission_assignment.manage", "student", "Manage student Mission assignments", "Create, edit and cancel Student Mission Assignments for an eligible Student in an authorized Center.", "mutation", "BO", CENTER_SCOPES),
  permission("student.profile.edit", "student", "Edit Student name in current Center", "Rename a Student only in their verified current Center with an explicit Center-scoped BO grant. No status or archival writes.", "mutation", "BO", CENTER_ONLY),
    permission("student.birth_profile.edit", "student", "Edit Student birth date in current Center", "Correct nullable Student birth date precision only in the verified current Center with an explicit Center-scoped BO grant, CAS and audit.", "mutation", "BO", CENTER_ONLY),
  // PAP-2043 / PLT-ATTR: sidecar action is distinct from the name-only permission.
  permission("student.custom_attribute.manage", "student", "Manage Student custom attribute values", "Update only typed sidecar values of an active Student in their explicitly authorized current Center, with separate native read authority, CAS and audit.", "mutation", "BO", CENTER_ONLY),
  // PAP-1844 (SCH-STUDENT-MGMT): create-only authority; never grants global search or intake void.
  permission("student.intake.create_center", "student", "Create Student Intake in one Center", "Create one Student, Parent/Guardian relationship and authoritative Student administrative affiliation in the selected authorized active Center. Cannot void globally owned Intake or browse other Centers.", "mutation", "BO", CENTER_ONLY),
  permission("student.profile.manage", "student", "Manage student intake identity", "Create a canonical BO Student Intake and neutralize that exact intake lifecycle by archiving its Student, ending its intake Guardian, and conditionally retiring only the exact intake-created Parent contact when dependency guards prove it safe.", "mutation", "BO", GLOBAL_ONLY),
  permission("membership.subscription.view", "membership", "View subscriptions", "View subscription, service-unit, pause, grace, and specialty entitlement state.", "read", "BO", ALL_SCOPES),
  permission("membership.subscription.manage", "membership", "Manage subscriptions", "Manage subscription commercial state, service units, pauses, grace, and specialty entitlements.", "mutation", "BO", ALL_SCOPES),
  permission("billing.view", "billing", "View billing", "View Product Plan pricing, Bills, Bill Items, payment state, and payment/refund history.", "read", "BO", ALL_SCOPES),
  permission("billing.manage", "billing", "Manage billing", "Configure Product Plans, create commercial sales, record or void payments/refunds, and void unpaid Bills.", "mutation", "BO", ALL_SCOPES),
  permission("student.content_preview.manage", "student", "Manage content preview", "Assign, replace, convert, or expire a Student's targeted member-content preview.", "mutation", "BOTH", ALL_SCOPES),
  permission("catalog.learning.view", "catalog", "View learning catalog", "View shared Learning Syllabus catalog metadata and version history within canonical curriculum-owner scope.", "read", "BO", LEARNING_CATALOG_SCOPES),
  permission("catalog.learning.manage", "catalog", "Manage learning catalog", "Manage Path, Specialty, Syllabus, and Piano learning catalog within canonical scope.", "mutation", "BO", CATALOG_SCOPES),
  // PAP-2171 / PAP-2163: explicit source capabilities; live admission is separate.
  permission("learning.mytime_workshop.ho_view", "learning", "View MyTime Workshop in HO", "Read Workshop events and bounded canonical lookup through actual Founder HO only.", "read", "BO", GLOBAL_ONLY),
  permission("learning.mytime_workshop.ho_manage", "learning", "Manage MyTime Workshop in HO", "Create, edit and logically cancel Workshop events through actual Founder HO with CAS, audit and replay.", "mutation", "BO", GLOBAL_ONLY),
  permission("learning.mytime_workshop.bo_view", "learning", "View MyTime Workshop in BO", "Read Workshop events in the selected authorized Center; GLOBAL is usable only by verified actual Founder, never a Manager global shortcut.", "read", "BO", CENTER_SCOPES),
  permission("learning.mytime_workshop_participation.bo_manage", "learning", "Manage Workshop Participation in BO", "Create Workshop Participation and record per-instance Usage within one explicitly authorized Center; requires audit and idempotency.", "mutation", "BO", CENTER_ONLY),
  // PAP-2524: exact private lesson field and assigned occurrence, not generic Mission CRUD.
  permission("learning.mission.lesson_mapping.edit", "learning", "Edit Mission lesson source", "Change only the private lesson source for an admitted Mission in an explicitly authorized Center; no Mission definition write.", "mutation", "BO", CENTER_ONLY),
  permission("learning.mission.lesson.read", "learning", "Read assigned private Mission lesson", "Read private lesson content only after native Staff Assignment occurrence and Center authority; no provider URL access.", "read", "TOS", CENTER_ONLY),
  permission("learning.mission.manage", "learning", "Manage Mission definitions", "Create, update and archive global Mission definitions through the Founder HO control plane only.", "mutation", "BO", GLOBAL_ONLY),
  permission("catalog.learning.publish", "catalog", "Publish learning catalog", "Publish immutable shared Learning Syllabus versions within canonical curriculum-owner scope.", "mutation", "BO", LEARNING_CATALOG_SCOPES),
  permission("practice.resource.view", "practice", "View Practice resources", "View canonical Piano Practice resources and version history within Path or global scope.", "read", "BO", PRACTICE_SCOPES),
  permission("practice.resource.manage", "practice", "Manage Practice resources", "Create and edit Piano Practice resource drafts within Path or global scope.", "mutation", "BO", PRACTICE_SCOPES),
  permission("practice.resource.publish", "practice", "Publish Practice resources", "Publish immutable Piano Practice resource versions within Path or global scope.", "mutation", "BO", PRACTICE_SCOPES),
  permission("practice.repertoire_access.manage", "practice", "Manage learner repertoire access", "Grant, inspect, and revoke explicit Student access to one Piano repertoire within Path or global scope.", "mutation", "BO", PRACTICE_SCOPES),
  permission("delivery.schedule.view", "delivery", "View delivery schedule", "Read authorized Running Classes and schedules without mutation authority.", "read", "BO", ALL_SCOPES),
  permission("delivery.schedule.manage", "delivery", "Manage delivery schedule", "Manage Learning Spaces, Running Classes, exclusions, materialization, and dated Session decisions.", "mutation", "BO", ALL_SCOPES),
  permission("operating_cycle.manage", "operating_cycle", "Manage operating cycle", "Create canonical Terms and TermWeeks for an authorized Center.", "mutation", "BO", CENTER_SCOPES),
  permission("operating_cycle.global_week.manage", "operating_cycle", "Manage canonical Global TermWeeks", "HO Founder creates and updates canonical Global TermWeeks without Center authority.", "mutation", "BO", GLOBAL_ONLY),
  permission("operating_cycle.global_week.lock", "operating_cycle", "Lock Global TermWeek registration", "Head Office-controlled global week stop-switch across all Centers (HO host boundary enforced by Team facade).", "mutation", "BO", GLOBAL_ONLY),
  permission("learning.policy.manage", "learning", "Manage learning policy", "Manage typed learner and member-content policy through Policy Center.", "mutation", "BO", GLOBAL_ONLY),
  permission("acquisition.lead.manage", "acquisition", "Manage acquisition leads", "View and manage acquisition intents and manual contact follow-up within authorized Center scope; GLOBAL authority may operate unassigned/public intents.", "mutation", "BO", CENTER_SCOPES),
  permission("open_studio.walkin_pass.view", "open_studio", "View Open Studio walk-in Pass", "Look up a manually issued walk-in Pass in the authorized Center; no mutation.", "read", "TOS", CENTER_ONLY),
  permission("open_studio.walkin_pass.consume", "open_studio", "Consume Open Studio walk-in Pass", "Verify holder and atomically consume an assigned Pass within the authorized Center, independent of Workforce attendance.", "mutation", "TOS", CENTER_ONLY),
  permission("open_studio.walkin_pass.manage", "open_studio", "Manage manually issued Open Studio Passes", "Create bounded batches and manage Center-scoped Pass inventory, assignment and revocation; does not authorize TOS consumption.", "mutation", "BOTH", CENTER_SCOPES),
  permission("open_studio.manage", "open_studio", "Manage Open Studio", "Manage Open Studio listings, Pass issuance, and bounded operational authority.", "mutation", "BOTH", ALL_SCOPES),
  // PAP-2133 / PAP-1854 #38012: BO private Student Draft only. No default role grants, Media or Publish.
  permission("piner.post.view", "piner", "View private Student post drafts", "Read draft posts in the authorized current selected Center. Global authority must be the canonical Founder.", "read", "BO", CENTER_SCOPES),
  permission("piner.post.create", "piner", "Create private Student post drafts", "Create a draft for an active affiliated Student in the authorized current selected Center, fixed publisher and atomic audit.", "mutation", "BO", CENTER_SCOPES),
  permission("piner.post.edit", "piner", "Edit private Student post caption", "Edit caption only with selected Center authorization, CAS and atomic audit. No media, publish or delete.", "mutation", "BO", CENTER_SCOPES),
  // PAP-2381: distinct BO workflow actions; no implicit role assignment.
  permission("piner.post.submit", "piner", "Submit private Post for approval", "Submit an authorized current Center Post with CAS, immutable media snapshot and atomic audit. No publish or member visibility.", "mutation", "BO", CENTER_SCOPES),
  permission("piner.post.diary.compose", "piner", "Compose Post from Diary media", "Claim, unlink and link scoped Afterschool Diary provenance in a private draft; requires separate source Diary read authority. No publish or member visibility.", "mutation", "BO", CENTER_SCOPES),
  // PAP-2404: source identities only; exclusive Founder HO Staging admission is separate.
  permission("piner.post.ho_view", "piner", "View HO Editorial queue", "Read private submitted Post decisions in authenticated Founder HO Staging only.", "read", "BO", GLOBAL_ONLY),
  permission("piner.post.ho_manage", "piner", "Manage HO Editorial decisions", "Return, Publish, Hide or Republish exact submitted Post revisions in authenticated Founder HO Staging only; requires view.", "mutation", "BO", GLOBAL_ONLY),
  permission("session.participation.manage", "participation", "Manage session participation", "Manage Registration and Booking request, admission, arrival, resolution, rejection, cancellation, and expiry.", "mutation", "BOTH", ALL_SCOPES),
] as const satisfies readonly PermissionDefinition[];

const registryByKey = new Map<string, PermissionDefinition>(PERMISSION_REGISTRY.map((definition) => [definition.key, definition]));

export function getPermissionDefinition(key: string): PermissionDefinition | null {
  return registryByKey.get(key) ?? null;
}

export function isPermissionApplicableToSurface(definition: PermissionDefinition, surface: "TOS" | "BO"): boolean {
  return definition.surfaceApplicability === "BOTH" || definition.surfaceApplicability === surface;
}

function permission(
  key: string,
  domain: string,
  displayLabel: string,
  description: string,
  accessKind: "read" | "mutation",
  surfaceApplicability: "TOS" | "BO" | "BOTH",
  allowedScopes: readonly ("GLOBAL" | "CENTER" | "PATH" | "RUNNING_CLASS")[],
  contextualPolicy: "SELF_STAFF_ONLY" | null = null,
): PermissionDefinition {
  return { key, domain, displayLabel, description, accessKind, surfaceApplicability, allowedScopes, contextualPolicy };
}
