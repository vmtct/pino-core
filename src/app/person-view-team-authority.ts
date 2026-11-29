// PAP-2437: unmounted Team eligibility adapter for the first bounded read capabilities.
// No normal subject session, grant, token, transport or business read is issued here.
import { readActiveStaffIdentityLinks } from "../modules/access-control/application/active-staff-identity-links";
import type { PersonViewAuthoritySource, PersonViewSelection, PersonViewReadScope } from "../modules/access-control/application/person-view-eligibility";
import { evaluateFeatureAuthorization, evaluateSurfaceEntitlement } from "../modules/access-control/domain/authorization";
import { AccessRepository } from "../modules/access-control/infrastructure/d1/access-repository";
import type { AccessPrincipal } from "../modules/access-control/domain/types";
import { CenterService } from "../modules/center/application/center-service";
import { D1CenterRepository } from "../modules/center/infrastructure/d1/center-repository";
import { PersonIdentityService } from "../modules/identity/application/person-identity-service";
import { WorkforceStaffMemberAccessProofProvider } from "../modules/workforce/application/staff-member-access-proof-provider";
import { parseCanonicalId } from "../platform/ids/canonical-id";

export function createPersonViewTeamAuthority(db: D1Database): PersonViewAuthoritySource {
  const access = new AccessRepository(db);
  const identity = new PersonIdentityService(db);
  const workforce = new WorkforceStaffMemberAccessProofProvider(db);
  const centers = new CenterService(new D1CenterRepository(db));
  return {
    async readCurrent(selection: PersonViewSelection, effectiveAt: string) {
      if (selection.surface === "PINER") return null;
      const linked = await identity.staffLink(selection.actorId);
      if (!linked || linked.personId !== selection.personId || linked.staffMemberId !== selection.actorId) return null;
      const links = await readActiveStaffIdentityLinks(db, [selection.actorId], []);
      if (links.length !== 1 || links[0]!.staffId !== selection.actorId) return null;
      const userId = parseCanonicalId<"access_user">(links[0]!.actorId);
      const state = await access.getUserState(userId);
      if (!state || state.status !== "active" || state.staffMemberId !== selection.actorId) return null;
      const staff = await workforce.getProof(selection.actorId);
      if (!staff?.active || staff.staffMemberId !== selection.actorId) return null;
      const grants = await access.listEffectiveGrants(userId, effectiveAt);
      // Never allow a Founder or support-capable target, regardless of role name or chosen surface.
      if (grants.some(g => (g.roleType === "system" && g.roleKey === "founder") || g.permissionKey === "access.support.impersonate")) return null;
      // Evaluation-only identity; not an authenticated principal, not returned or used by a transport.
      const subject: AccessPrincipal = { userId, staffMemberId: selection.actorId, externalProvider: "support", externalSubject: "eligibility-only", email: "" };
      const resource = selection.surface === "BO" ? { centerId: selection.centerId } : { targetStaffMemberId: selection.actorId };
      if (selection.surface === "BO") {
        const center = await centers.getCenter(selection.centerId);
        if (!center || center.status !== "active") return null;
        // The Manager context is explicitly Center-bound, not a global entry or role label.
        if (!grants.some(g => g.permissionKey === "team.bo.access" && g.scopeType === "CENTER" && g.scopeId === selection.centerId)) return null;
      } else if (grants.some(g => g.permissionKey === "team.bo.access")) {
        // Keep legacy Staff-only TOS support boundary until separate multi-surface integration.
        return null;
      }
      const readKey = selection.surface === "BO" ? "staff.record.view" : "staff.profile.view_self";
      const surfaceAllowed = evaluateSurfaceEntitlement(subject, selection.surface, resource, grants, staff).allowed;
      const readAllowed = evaluateFeatureAuthorization(subject, readKey, resource, grants).allowed;
      if (!surfaceAllowed || !readAllowed) return null;
      const readScope: PersonViewReadScope = selection.surface === "BO" ? {kind:"BO_CENTER_STAFF_DIRECTORY",centerId:selection.centerId} : {kind:"TOS_SELF_PROFILE"};
      return Object.freeze({ selection, activeActor: true, activeAccount: true, canonicalReadEntitlement: true, protectedSubject: false, subjectAccessUserId: userId,readScope:Object.freeze(readScope) });
    },
  };
}
