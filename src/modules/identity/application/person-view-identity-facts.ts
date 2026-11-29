// PAP-2437: bounded server-owned identity facts for support VIEW portfolio only.
// No credentials, normal member principal or business data returned.
import { isCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { ParentStudentAccessService } from "./parent-student-access-service";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

type Selection = Readonly<{ personId: CanonicalId<"person">; actorId: CanonicalId; actorKind: "STUDENT" | "PARENT" | "GUEST"; program: "AFTERSCHOOL" | "MYTIME"; studentId: CanonicalId<"student_profile"> | null }>;
type ActorRow = { id: string; personId: string | null; status: string };
export type PinerViewIdentityFacts = Readonly<{ subjectPersonId: CanonicalId<"person">; staffIds: readonly CanonicalId<"staff_member">[] }>;

export async function readPinerViewIdentityFacts(db: D1Database, target: Selection, at: string): Promise<PinerViewIdentityFacts | null> {
  if (![target.personId,target.actorId].every(isCanonicalId) || !Number.isFinite(Date.parse(at))) return null;
  const account = (await db.prepare("SELECT person_id personId,status FROM person_piner_accounts WHERE person_id=? LIMIT 2")
    .bind(target.personId).all<{personId:string;status:string}>()).results;
  if (account.length !== 1 || account[0]?.personId !== target.personId || account[0].status !== "ACTIVE") return null;
  // Exact canonical role-specific views; no demographic matching or login-readiness query.
  const student = async (id: string) => {
    const rows = (await db.prepare("SELECT id,person_id personId,status FROM student_profile_identity_view WHERE id=? LIMIT 2")
      .bind(id).all<ActorRow>()).results;
    const r = rows[0];
    return rows.length === 1 && r?.id === id && r.status === "ACTIVE" && r.personId && isCanonicalId(r.personId)
      ? parseCanonicalId<"person">(r.personId) : null;
  };
  let subjectPersonId: CanonicalId<"person"> = target.personId;
  if (target.actorKind === "STUDENT") {
    if (target.program !== "AFTERSCHOOL" || target.studentId !== target.actorId || await student(target.actorId) !== target.personId) return null;
  } else if (target.actorKind === "PARENT") {
    const rows = (await db.prepare("SELECT id,person_id personId,status FROM parent_user_identity_view WHERE id=? LIMIT 2")
      .bind(target.actorId).all<ActorRow>()).results;
    if (rows.length !== 1 || rows[0]?.id !== target.actorId || rows[0].personId !== target.personId || rows[0].status !== "ACTIVE") return null;
    if (target.program === "AFTERSCHOOL") {
      if (!target.studentId || !isCanonicalId(target.studentId)) return null;
      try {
        await new ParentStudentAccessService(db).requireParentCanAccessStudent(parseCanonicalId<"parent_user">(target.actorId),target.studentId,at);
      } catch (cause) {
        if (cause instanceof DomainError && cause.code === ErrorCode.ParentStudentAccessDenied) return null;
        throw cause;
      }
      const owner = await student(target.studentId);
      if (!owner) return null;
      subjectPersonId = owner;
    } else if (target.program !== "MYTIME" || target.studentId !== null) return null;
  } else if (target.actorKind === "GUEST") {
    if (target.program !== "MYTIME" || target.studentId !== null) return null;
    // Guest has no lifecycle status column; existence of the exact canonical relation plus ACTIVE account is required.
    const rows = (await db.prepare("SELECT id,person_id personId FROM mytime_guest_identity_view WHERE id=? LIMIT 2")
      .bind(target.actorId).all<{id:string;personId:string}>()).results;
    if (rows.length !== 1 || rows[0]?.id !== target.actorId || rows[0].personId !== target.personId) return null;
  } else return null;
  const staff = (await db.prepare("SELECT staff_member_id staffId FROM person_staff_member_links WHERE person_id=? LIMIT 2")
    .bind(target.personId).all<{staffId:string}>()).results;
  if (staff.length > 1 || staff.some(r => !isCanonicalId(r.staffId))) return null;
  return Object.freeze({ subjectPersonId, staffIds: Object.freeze(staff.map(r => parseCanonicalId<"staff_member">(r.staffId))) });
}
