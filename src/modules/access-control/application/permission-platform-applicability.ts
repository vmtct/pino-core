import type { PermissionDefinition } from "../domain/types";
import { FOUNDER_APPROVED_PLATFORMS } from "./permission-platform-founder-approved";

/**
 * PAP-1506 / PLT-ACCESS: UI applicability is evidence about a platform consumer,
 * not the Core BO/TOS authorization surface or a grant. Unverified keys are null.
 * Never classify an unknown key by prefix, domain or surfaceApplicability.
 */
export type UiPlatform = "HO" | "BO" | "TOS";

const VERIFIED_CONSUMERS: Readonly<Record<UiPlatform, readonly string[]>> = {
  // HO Founder-only modules and explicit narrow facades (Team OS app/ho + lib/ho-*).
  // tv.launch is only inspected as role membership in HO QA, not executed there.
  HO: [
    "bo.operations.view",
    "access.staff_password.reset",
    "access.role.view",
    "access.role.edit",
    "access.role.assign",
    "access.audit.view",
    "staff.compensation.manage",
    "workforce.shift_template.ho_manage",
    "pinoria.item.view",
    "pinoria.item.manage",
    "catalog.learning.view",
    "learning.mission.manage",
    "operating_cycle.global_week.manage",
    "operating_cycle.global_week.lock",
    "open_studio.walkin_pass.manage",
  ],
  // Verified BO feature consumers (Team OS app/bo + lib/bo-*).
  BO: [
    "team.bo.access",
    "bo.operations.view",
    "pinoria.self.create",
    "pinoria.self.item.manage",
    "pinoria.self.item.view",
    "pinoria.self.loadout.manage",
    "pinoria.self.loadout.view",
    "pinoria.avatar.directory.view",
    // PAP-2153: approved native BO Avatar World consumer; UI metadata only.
    "pinoria.world.avatar.view",
    "pinoria.world.avatar.grant",
    "pinoria.world.avatar.configure",
    "pinoria.world.avatar.set_live",
    "bo.shared_view.manage",
    "access.staff_password.reset",
    "access.audit.view",
    "identity.parent_directory.view",
    "identity.person_account.view",
    "identity.person_account.create",
    "identity.parent.create",
    "workforce.plan.view",
    "payroll.period.view",
    "workforce.plan.edit",
    "session.roster.view",
    "tv.view",
    "student.profile.view",
    "student.mission_assignment.view",
    "student.mission_assignment.manage",
    "membership.subscription.view",
    "billing.view",
    "billing.manage",
    "delivery.schedule.view",
    "delivery.schedule.manage",
    "acquisition.lead.manage",
    "open_studio.walkin_pass.manage",
  ],
  // Explicit Core src/transport/tos command/read consumers, plus Staff timekeeping
  // self-service enforced in Core Workforce. BO transport membership does not imply UI BO.
  TOS: [
    "toppi.attendance.view",
    "toppi.attendance.manage",
    "session.attendance.submit",
    "session.evidence.submit",
    "session.learning_owner.manage",
    "session.roster.view",
    "tv.launch",
    "pinoria.presentation.view",
    "pinoria.presentation.control",
    "student.arrival.manage",
    "pinoria.wish.view",
    "pinoria.wish.draw",
    "pinoria.shop.view",
    "pinoria.shop.purchase",
    "pinoria.wardrobe.view",
    "pinoria.wardrobe.manage",
    "pinoria.wardrobe.grant",
    "pinoria.onboarding.run",
    "pinoria.activity.view",
    "pinoria.companion.hatch",
    "pinoria.companion.ritual",
    "pinoria.reward.grant",
    "pinoria.competency.award",
    "pinoria.companion.feed",
    "student.profile.view",
    "billing.manage",
    "open_studio.walkin_pass.view",
    "open_studio.walkin_pass.consume",
    "open_studio.manage",
    "session.participation.manage",
    "staff.timekeeping.record_self",
    // TOS staff self-service action guards in Core Workforce applications.
    "workforce.training.view_self",
    "workforce.training.progress_self",
    "workforce.availability.submit",
    "payroll.income.view_own",
    "payroll.extra_time.view_own",
    "payroll.extra_time.request",
    "staff.schedule.view_self",
    "staff.profile.view_self",
    "staff.profile.update_self",
    "staff.timekeeping.view_self",
  ],
};

export function verifiedPlatformCatalogKeys(): Readonly<Record<UiPlatform, readonly string[]>> {
  return VERIFIED_CONSUMERS;
}

export function applicablePlatformsForKey(key: string): UiPlatform[] | null {
  // Founder-reviewed taxonomy takes precedence over source-derived consumers.
  // [] explicitly means no UI; null is reserved for an unclassified future key.
  if (Object.prototype.hasOwnProperty.call(FOUNDER_APPROVED_PLATFORMS, key))
    return Array.from(FOUNDER_APPROVED_PLATFORMS[key] as readonly UiPlatform[]);
  const result = (["HO", "BO", "TOS"] as const).filter((platform) => VERIFIED_CONSUMERS[platform].includes(key));
  return result.length ? [...result] : null;
}

export function projectPermissionCatalog(definitions: readonly PermissionDefinition[]) {
  return definitions.map((definition) => ({
    ...definition,
    allowedScopes: [...definition.allowedScopes],
    applicablePlatforms: applicablePlatformsForKey(definition.key),
  }));
}
