// PAP-2437: unmounted Piner authority adapter for the existing private Portfolio read contract only.
// Does not create a normal member session or return any publication/media data.
import { readActiveStaffIdentityLinks } from "../modules/access-control/application/active-staff-identity-links";
import type { PersonViewAuthoritySource, PersonViewSelection, PersonViewReadScope } from "../modules/access-control/application/person-view-eligibility";
import { AccessRepository } from "../modules/access-control/infrastructure/d1/access-repository";
import { readPinerViewIdentityFacts } from "../modules/identity/application/person-view-identity-facts";
import { parseCanonicalId } from "../platform/ids/canonical-id";

export function createPersonViewPinerAuthority(db: D1Database): PersonViewAuthoritySource {
  const access = new AccessRepository(db);
  return {
    async readCurrent(selection: PersonViewSelection, effectiveAt: string) {
      if (selection.surface !== "PINER") return null;
      const facts = await readPinerViewIdentityFacts(db,selection,effectiveAt);
      if (!facts) return null;
      const links = await readActiveStaffIdentityLinks(db,facts.staffIds,[]);
      if (links.length > 1) return null;
      const subjectAccessUserId = links[0] ? parseCanonicalId<"access_user">(links[0].actorId) : null;
      if (subjectAccessUserId) {
        const state = await access.getUserState(subjectAccessUserId);
        if (!state || state.status !== "active" || state.staffMemberId !== links[0]?.staffId) return null;
        const grants = await access.listEffectiveGrants(subjectAccessUserId,effectiveAt);
        if (grants.some(g => (g.roleType === "system" && g.roleKey === "founder") || g.permissionKey === "access.support.impersonate")) return null;
      }
      const readScope: PersonViewReadScope = selection.program === "AFTERSCHOOL"
        ? { kind:"PINER_PRIVATE_PORTFOLIO", program:"AFTERSCHOOL", subjectPersonId:facts.subjectPersonId, studentId:selection.studentId }
        : { kind:"PINER_PRIVATE_PORTFOLIO", program:"MYTIME", subjectPersonId:facts.subjectPersonId, studentId:null };
      // PAP-2391 #55856: current published Post scope is exact subject ownership; program is selector, not a grant.
      // Future data plane must invoke the existing publication/privacy/media reader and revalidate the support session.
      return Object.freeze({ selection, activeActor:true, activeAccount:true, canonicalReadEntitlement:true, protectedSubject:false, subjectAccessUserId, readScope:Object.freeze(readScope) });
    },
  };
}
