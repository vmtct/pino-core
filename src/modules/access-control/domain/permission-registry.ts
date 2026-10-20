import type { PermissionDefinition } from "./types";

const ALL_SCOPES = ["GLOBAL", "CENTER", "PATH", "RUNNING_CLASS"] as const;
const GLOBAL_ONLY = ["GLOBAL"] as const;
const CATALOG_SCOPES = ["GLOBAL", "CENTER", "PATH"] as const;
const LEARNING_CATALOG_SCOPES = ["GLOBAL", "PATH"] as const;
const PRACTICE_SCOPES = ["GLOBAL", "PATH"] as const;
const CENTER_SCOPES = ["GLOBAL", "CENTER"] as const;
const CENTER_ONLY = ["CENTER"] as const;

export const PERMISSION_REGISTRY = [
  permission("team.bo.access", "team", "Back Office access", "Enter the PINO Team Back Office surface. Feature actions still require their own permission.", "read", "BO", ALL_SCOPES),
  permission("bo.operations.view", "bo", "View BO operations", "View the Founder operational read plane across canonical Catalog and Delivery data.", "read", "BO", GLOBAL_ONLY),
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

  permission("identity.parent_pin.manage", "identity", "Manage Parent PIN", "Issue or reset a temporary Parent PIN through the governed staff control plane.", "mutation", "BO", GLOBAL_ONLY),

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
  permission("staff.timekeeping.correct", "staff", "Correct staff timekeeping", "Append bounded manager corrections or resolve missed checkout for canonical TimekeepingSession attendance within authorized Center scope.", "mutation", "BO", CENTER_SCOPES),
  permission("workforce.plan.edit", "workforce", "Edit workforce plans", "Edit workforce planning state within assigned scope.", "mutation", "BO", ALL_SCOPES),
  permission("workforce.plan.publish", "workforce", "Publish workforce plans", "Publish workforce plans within assigned scope.", "mutation", "BO", ALL_SCOPES),
  permission("workforce.assignment.assign", "workforce", "Assign workforce", "Create or change workforce assignments.", "mutation", "BO", ALL_SCOPES),
  permission("workforce.shift_template.manage", "workforce", "Manage shift templates", "Create and activate or deactivate operational Shift Templates.", "mutation", "BO", ALL_SCOPES),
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

  permission("staff.record.view", "staff", "View staff records", "View an authorized staff operational record.", "read", "BO", ALL_SCOPES),
  permission("staff.record.private.view", "staff", "View private staff data", "View authorized Staff CCCD, Bank information, and protected CCCD documents.", "read", "BO", CENTER_SCOPES),
  permission("staff.record.create", "staff", "Create staff records", "Create a native canonical StaffMember record.", "mutation", "BO", ALL_SCOPES),
  permission("staff.record.update", "staff", "Update staff records", "Update authorized staff operational and profile fields.", "mutation", "BO", ALL_SCOPES),
  permission("staff.record.status.manage", "staff", "Manage staff status", "Activate or deactivate a canonical StaffMember.", "mutation", "BO", ALL_SCOPES),

  permission("workforce.availability.submit", "workforce", "Submit availability", "Submit own workforce availability.", "mutation", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),
  permission("workforce.preference.submit", "workforce", "Submit preference", "Submit own workforce preferences.", "mutation", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),
  permission("workforce.absence.report", "workforce", "Report absence", "Report own workforce absence.", "mutation", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),
  permission("payroll.income.view_own", "payroll", "View own income", "Read only the authenticated Staff own pay-period income and immutable settlement history for an authorized Center.", "read", "TOS", CENTER_SCOPES, "SELF_STAFF_ONLY"),
  permission("payroll.extra_time.view_own", "payroll", "View own extra-time requests", "Read only the authenticated Staff extra-time request history for authorized Center.", "read", "TOS", CENTER_SCOPES, "SELF_STAFF_ONLY"),
  permission("payroll.extra_time.request", "payroll", "Request extra paid time", "Create a reasoned extra-time request for one authenticated Staff shift; no salary is added automatically.", "mutation", "TOS", CENTER_SCOPES, "SELF_STAFF_ONLY"),
  permission("workforce.support.request", "workforce", "Request workforce support", "Request support for own workforce context.", "mutation", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),

  permission("staff.schedule.view_self", "staff", "View own schedule", "View the authenticated staff member's current compatibility schedule.", "read", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),
  permission("staff.profile.view_self", "staff", "View own profile", "View the authenticated staff member's operational profile.", "read", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),
  permission("staff.profile.update_self", "staff", "Update own profile", "Update allowed fields on the authenticated staff member's operational profile.", "mutation", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),
  permission("staff.timekeeping.view_self", "staff", "View own timekeeping", "View the authenticated staff member's timekeeping history.", "read", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),
  permission("staff.timekeeping.record_self", "staff", "Record own timekeeping", "Record check-in or check-out for the authenticated staff member.", "mutation", "TOS", ALL_SCOPES, "SELF_STAFF_ONLY"),

  permission("session.attendance.submit", "session", "Submit attendance", "Submit attendance for an authorized operational session context.", "mutation", "TOS", ALL_SCOPES),
  permission("session.evidence.submit", "session", "Submit evidence", "Submit learning evidence for an authorized operational session context.", "mutation", "TOS", ALL_SCOPES),
  permission("session.learning_owner.manage", "session", "Manage session Learning Owner", "Assign or change the canonical Learning Owner for an authorized Session through Back Office.", "mutation", "BO", ALL_SCOPES),
  permission("session.roster.view", "session", "View session roster", "View bounded expected and resolved rosters in an authorized operational or management context.", "read", "BOTH", ALL_SCOPES),
  permission("tv.view", "tv", "View TVs", "View code-provisioned TV definitions and registered display devices within authorized scope.", "read", "BOTH", CENTER_SCOPES),
  permission("tv.launch", "tv", "Launch TVs", "Launch a bounded TV runtime session for an authorized Global or Center TV definition.", "mutation", "TOS", CENTER_SCOPES),
  permission("tv.manage", "tv", "Manage TV devices", "Register and manage physical display devices and their default TV within authorized scope.", "mutation", "BO", CENTER_SCOPES),
  permission("pinoria.tv.config.view", "pinoria", "View Pinoria TV configuration", "Inspect private TV spatial configuration revisions and active version in authorized scope.", "read", "BO", CENTER_SCOPES),
  permission("pinoria.tv.config.manage", "pinoria", "Edit Pinoria TV configuration", "Save private drafts of spatial TV configuration without publishing.", "mutation", "BO", CENTER_SCOPES),
  permission("pinoria.tv.config.publish", "pinoria", "Publish Pinoria TV configuration", "Publish or revert validated TV configuration by optimistic revision in authorized scope.", "mutation", "BO", CENTER_SCOPES),
  permission("student.arrival.manage", "student", "Manage student arrival", "Check canonical Students into and out of a Center Visit context.", "mutation", "TOS", ALL_SCOPES),
  permission("pinoria.wish.view", "pinoria", "View Pinoria Wish", "View active Wish banners, learner Wish state, Energy Seed availability, and bounded Wish history within Center scope.", "read", "TOS", CENTER_SCOPES),
  permission("pinoria.wish.draw", "pinoria", "Draw Pinoria Wish", "Commit an earned-currency Pinoria Wish draw for an authorized learner within Center scope.", "mutation", "TOS", CENTER_SCOPES),
  permission("pinoria.wardrobe.view", "pinoria", "View Pinoria Wardrobe", "View learner-owned wearable variants and the current eight-slot Pinoria loadout within Center scope.", "read", "TOS", CENTER_SCOPES),
  permission("pinoria.wardrobe.manage", "pinoria", "Manage Pinoria Wardrobe", "Apply an owned and slot-compatible Pinoria loadout for an authorized learner within Center scope.", "mutation", "TOS", CENTER_SCOPES),
  permission("pinoria.wardrobe.grant", "pinoria", "Grant Pinoria Wardrobe item", "Grant one bounded MVP wearable variant with explicit provenance for an authorized learner within Center scope.", "mutation", "TOS", CENTER_SCOPES),
  permission("pinoria.effect.catalog.view", "pinoria", "View Pinoria Effect catalog", "View code-defined Pinoria Effect identity, implementation version, capabilities, and read-only behavior documentation.", "read", "BO", GLOBAL_ONLY),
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
  permission("student.profile.manage", "student", "Manage student intake identity", "Create a canonical BO Student Intake and neutralize that exact intake lifecycle by archiving its Student, ending its intake Guardian, and conditionally retiring only the exact intake-created Parent contact when dependency guards prove it safe.", "mutation", "BO", GLOBAL_ONLY),
  permission("membership.subscription.view", "membership", "View subscriptions", "View subscription, service-unit, pause, grace, and specialty entitlement state.", "read", "BO", ALL_SCOPES),
  permission("membership.subscription.manage", "membership", "Manage subscriptions", "Manage subscription commercial state, service units, pauses, grace, and specialty entitlements.", "mutation", "BO", ALL_SCOPES),
  permission("billing.view", "billing", "View billing", "View Product Plan pricing, Bills, Bill Items, payment state, and payment/refund history.", "read", "BO", ALL_SCOPES),
  permission("billing.manage", "billing", "Manage billing", "Configure Product Plans, create commercial sales, record or void payments/refunds, and void unpaid Bills.", "mutation", "BO", ALL_SCOPES),
  permission("student.content_preview.manage", "student", "Manage content preview", "Assign, replace, convert, or expire a Student's targeted member-content preview.", "mutation", "BOTH", ALL_SCOPES),
  permission("catalog.learning.view", "catalog", "View learning catalog", "View shared Learning Syllabus catalog metadata and version history within canonical curriculum-owner scope.", "read", "BO", LEARNING_CATALOG_SCOPES),
  permission("catalog.learning.manage", "catalog", "Manage learning catalog", "Manage Path, Specialty, Syllabus, and Piano learning catalog within canonical scope.", "mutation", "BO", CATALOG_SCOPES),
  permission("catalog.learning.publish", "catalog", "Publish learning catalog", "Publish immutable shared Learning Syllabus versions within canonical curriculum-owner scope.", "mutation", "BO", LEARNING_CATALOG_SCOPES),
  permission("practice.resource.view", "practice", "View Practice resources", "View canonical Piano Practice resources and version history within Path or global scope.", "read", "BO", PRACTICE_SCOPES),
  permission("practice.resource.manage", "practice", "Manage Practice resources", "Create and edit Piano Practice resource drafts within Path or global scope.", "mutation", "BO", PRACTICE_SCOPES),
  permission("practice.resource.publish", "practice", "Publish Practice resources", "Publish immutable Piano Practice resource versions within Path or global scope.", "mutation", "BO", PRACTICE_SCOPES),
  permission("practice.repertoire_access.manage", "practice", "Manage learner repertoire access", "Grant, inspect, and revoke explicit Student access to one Piano repertoire within Path or global scope.", "mutation", "BO", PRACTICE_SCOPES),
  permission("delivery.schedule.manage", "delivery", "Manage delivery schedule", "Manage Learning Spaces, Running Classes, exclusions, materialization, and dated Session decisions.", "mutation", "BO", ALL_SCOPES),
  permission("operating_cycle.manage", "operating_cycle", "Manage operating cycle", "Create canonical Terms and TermWeeks for an authorized Center.", "mutation", "BO", CENTER_SCOPES),
  permission("learning.policy.manage", "learning", "Manage learning policy", "Manage typed learner and member-content policy through Policy Center.", "mutation", "BO", GLOBAL_ONLY),
  permission("acquisition.lead.manage", "acquisition", "Manage acquisition leads", "View and manage acquisition intents and manual contact follow-up within authorized Center scope; GLOBAL authority may operate unassigned/public intents.", "mutation", "BO", CENTER_SCOPES),
  permission("open_studio.manage", "open_studio", "Manage Open Studio", "Manage Open Studio listings, Pass issuance, and bounded operational authority.", "mutation", "BOTH", ALL_SCOPES),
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
