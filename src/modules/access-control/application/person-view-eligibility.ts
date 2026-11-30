// PAP-2437 / PLT-ACCESS: private, unmounted VIEW-only eligibility contract.
// Authority sources are server-owned composition dependencies, never request DTOs.
import { isCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { AccessPrincipal } from "../domain/types";
import type { AccessRepository } from "../infrastructure/d1/access-repository";
import type { PersonViewSessionSnapshot } from "../domain/person-view-session-plan";
import { evaluateFeatureEntryAuthorization } from "../domain/authorization";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

export type PersonViewSelection =
  | Readonly<{ personId: CanonicalId<"person">; actorId: CanonicalId<"staff_member">; actorKind: "STAFF"; surface: "TOS"; centerId: null }>
  | Readonly<{ personId: CanonicalId<"person">; actorId: CanonicalId<"staff_member">; actorKind: "MANAGER"; surface: "BO"; centerId: CanonicalId<"center"> }>
  | Readonly<{ personId: CanonicalId<"person">; actorId: CanonicalId; actorKind: "STUDENT" | "PARENT"; surface: "PINER"; program: "AFTERSCHOOL"; studentId: CanonicalId<"student_profile"> }>
  | Readonly<{ personId: CanonicalId<"person">; actorId: CanonicalId; actorKind: "GUEST" | "PARENT"; surface: "PINER"; program: "MYTIME"; studentId: null }>;

export type PersonViewReadScope =
  | Readonly<{ kind: "TOS_SELF_PROFILE" }>
  | Readonly<{ kind: "BO_CENTER_STAFF_DIRECTORY"; centerId: CanonicalId<"center"> }>
  | Readonly<{ kind: "PINER_PRIVATE_PORTFOLIO"; program: "AFTERSCHOOL"; subjectPersonId: CanonicalId<"person">; studentId: CanonicalId<"student_profile"> }>
  | Readonly<{ kind: "PINER_PRIVATE_PORTFOLIO"; program: "MYTIME"; subjectPersonId: CanonicalId<"person">; studentId: null }>;

export type PersonViewEligibleContext = Readonly<{ selection: PersonViewSelection; readScope: PersonViewReadScope; subjectAccessUserId: CanonicalId<"access_user"> | null }>;

export type PersonViewAuthorityProof = Readonly<{
  readScope: PersonViewReadScope;
  selection: PersonViewSelection;
  activeActor: boolean;
  activeAccount: boolean;
  canonicalReadEntitlement: boolean;
  protectedSubject: boolean;
  subjectAccessUserId: CanonicalId<"access_user"> | null;
}>;

export interface PersonViewAuthoritySource {
  // Must re-read current canonical authority for this exact selection on every invocation.
  // Unsupported, ambiguous or unavailable provider must return null or throw.
  readCurrent(selection: PersonViewSelection, effectiveAt: string): Promise<PersonViewAuthorityProof | null>;
}

type FounderAuthority = {
  authorizeFounderHo(actor: AccessPrincipal): Promise<void>;
  authorize(actor: AccessPrincipal, permissionKey: string, resource: Record<string, never>): Promise<void>;
};

export class PersonViewEligibilityService {
  constructor(
    private readonly founder: FounderAuthority,
    private readonly team: PersonViewAuthoritySource,
    private readonly piner: PersonViewAuthoritySource | null,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async requireEligible(actor: AccessPrincipal, input: unknown): Promise<PersonViewEligibleContext> {
    if (actor.externalProvider === "support" || !isCanonicalId(actor.userId)) denied();
    // Founder proof is additional to explicit support permission. Never use these grants on target data.
    await this.founder.authorizeFounderHo(actor);
    await this.founder.authorize(actor, "access.support.impersonate", {});
    return readTarget(actor.userId,input,this.team,this.piner,this.clock().toISOString());
  }
}

// Target verification only: neither a normal login nor support authorization.
async function readTarget(actorUserId:CanonicalId<"access_user">,input:unknown,team:PersonViewAuthoritySource,piner:PersonViewAuthoritySource|null,at:string):Promise<PersonViewEligibleContext> {
    const target = parsePersonViewSelection(input);
    const provider = target.surface === "PINER" ? piner : team;
    if (!provider) denied();
    const proof = await provider.readCurrent(target, at);
    if (!proof || proof.activeActor !== true || proof.activeAccount !== true ||
      proof.canonicalReadEntitlement !== true || proof.protectedSubject !== false ||
      !sameSelection(target, proof.selection) || !matchesScope(target, proof.readScope)) denied();
    if (proof.subjectAccessUserId !== null && (!isCanonicalId(proof.subjectAccessUserId) ||
      proof.subjectAccessUserId === actorUserId)) denied();
    if (target.surface !== "PINER" && proof.subjectAccessUserId === null) denied();
    // No PIN, mobile, ordinary session or login readiness in this contract (Founder decision B).
    return Object.freeze({selection:target,readScope:Object.freeze({...proof.readScope}),subjectAccessUserId:proof.subjectAccessUserId});
}

// Only for a server-owned snapshot already authenticated by the bound store.
// Never construct or emit an AccessPrincipal from a support credential.
export class PersonViewBoundAuthority {
  constructor(
    private readonly access:Pick<AccessRepository,"getUserState"|"listEffectiveGrants">,
    private readonly team:PersonViewAuthoritySource,
    private readonly piner:PersonViewAuthoritySource|null,
    private readonly clock:()=>Date=()=>new Date(),
  ) {}
  private async requireFounder(actorUserId:CanonicalId<"access_user">,at:string) {
    const state=await this.access.getUserState(actorUserId);
    if(state?.status!=="active") denied();
    const grants=(await this.access.listEffectiveGrants(actorUserId,at)).filter(g=>g.scopeType==="GLOBAL"&&g.scopeId===null);
    if(!grants.some(g=>g.roleKey==="founder"&&g.roleType==="system")||
      !evaluateFeatureEntryAuthorization("access.support.impersonate",grants).allowed) denied();
  }
  async requireCurrent(snapshot:PersonViewSessionSnapshot):Promise<PersonViewEligibleContext> {
    const at=this.clock().toISOString();
    if(!isCanonicalId(snapshot.sessionId)||!isCanonicalId(snapshot.actorUserId)||
       (snapshot.state!=="PENDING_LAUNCH"&&snapshot.state!=="ACTIVE")||
       snapshot.issuedAt>at||snapshot.expiresAt<=at) denied();
    await this.requireFounder(snapshot.actorUserId,at);
    const target=await readTarget(snapshot.actorUserId,snapshot.target.selection,this.team,this.piner,at);
    if(JSON.stringify(target)!==JSON.stringify(snapshot.target)) denied();
    const latest=this.clock().toISOString();
    if(latest>=snapshot.expiresAt) denied();
    await this.requireFounder(snapshot.actorUserId,latest);
    return target;
  }
}

function matchesScope(target: PersonViewSelection, scope: PersonViewReadScope): boolean {
  if (!scope || typeof scope !== "object") return false;
  if (target.surface === "TOS") return scope.kind === "TOS_SELF_PROFILE" && Object.keys(scope).length === 1;
  if (target.surface === "BO") return scope.kind === "BO_CENTER_STAFF_DIRECTORY" && scope.centerId === target.centerId && Object.keys(scope).length === 2;
  if (scope.kind !== "PINER_PRIVATE_PORTFOLIO" || scope.program !== target.program || Object.keys(scope).length !== 4 ||
      typeof scope.subjectPersonId !== "string" || !isCanonicalId(scope.subjectPersonId) || scope.studentId !== target.studentId) return false;
  return target.actorKind === "PARENT" && target.program === "AFTERSCHOOL" || scope.subjectPersonId === target.personId;
}

function sameSelection(a: PersonViewSelection, b: PersonViewSelection): boolean {
  return JSON.stringify(a) === JSON.stringify(parsePersonViewSelection(b));
}

export function parsePersonViewSelection(input: unknown): PersonViewSelection {
  if (!input || typeof input !== "object" || Array.isArray(input)) denied();
  const row = input as Record<string, unknown>;
  const id = (key: string) => {
    const value = row[key];
    if (typeof value !== "string" || !isCanonicalId(value)) denied();
    return value;
  };
  const keys = (extra: string[]) => {
    const expected = ["personId", "actorId", "actorKind", "surface", ...extra].sort();
    const actual = Object.keys(row).sort();
    if (expected.length !== actual.length || expected.some((k, i) => k !== actual[i])) denied();
  };
  const personId = id("personId") as CanonicalId<"person">;
  const actorId = id("actorId");
  if (row.surface === "TOS" && row.actorKind === "STAFF") {
    keys(["centerId"]);
    if (row.centerId !== null) denied();
    return Object.freeze({ personId, actorId: actorId as CanonicalId<"staff_member">, actorKind: "STAFF", surface: "TOS", centerId: null });
  }
  if (row.surface === "BO" && row.actorKind === "MANAGER") {
    keys(["centerId"]);
    return Object.freeze({ personId, actorId: actorId as CanonicalId<"staff_member">, actorKind: "MANAGER", surface: "BO", centerId: id("centerId") as CanonicalId<"center"> });
  }
  if (row.surface === "PINER") {
    keys(["program", "studentId"]);
    if (row.program === "AFTERSCHOOL" && (row.actorKind === "STUDENT" || row.actorKind === "PARENT")) {
      const studentId = id("studentId") as CanonicalId<"student_profile">;
      if (row.actorKind === "STUDENT" && actorId !== studentId) denied();
      return Object.freeze({ personId, actorId, actorKind: row.actorKind, surface: "PINER", program: "AFTERSCHOOL", studentId });
    }
    if (row.program === "MYTIME" && (row.actorKind === "GUEST" || row.actorKind === "PARENT") && row.studentId === null) {
      return Object.freeze({ personId, actorId, actorKind: row.actorKind, surface: "PINER", program: "MYTIME", studentId: null });
    }
  }
  denied();
}

function denied(): never {
  throw new DomainError({ code: ErrorCode.AccessSupportSessionDenied, message: "Person VIEW context is not eligible", category: "forbidden", httpStatus: 403 });
}
