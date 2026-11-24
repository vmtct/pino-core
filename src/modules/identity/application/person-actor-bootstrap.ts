import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { identityAudit } from "./identity-support";
import { normalizeParentContact } from "../domain/parent-user";
import type { PersonDemographics, PersonGender, PersonBirthPrecision } from "../domain/person";

export function normalizePersonMobile(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value.trim() === "") return null;
  return normalizeParentContact("PHONE", value);
}

export type PersonActorLink =
  | { kind: "STUDENT"; actorId: CanonicalId<"student_profile"> }
  | { kind: "PARENT"; actorId: CanonicalId<"parent_user"> }
  | { kind: "STAFF"; actorId: CanonicalId<"staff_member"> };

export interface PersonBootstrapDemographics {
  fullName?: string | null;
  gender?: PersonGender | null;
  birthYear?: number | null;
  birthMonth?: number | null;
  birthDay?: number | null;
  birthPrecision?: PersonBirthPrecision;
}

export interface PersonBootstrapPlan {
  personId: CanonicalId<"person">;
  statements: D1PreparedStatement[];
}

/**
 * Creates a new Person and its canonical actor-role link.
 * Callers MUST append these statements to the same D1AtomicWriter batch as
 * the actor INSERT. This helper never creates Self, credentials, sessions,
 * permissions, program entitlements or dependent-profile access.
 */
export function preparePersonBootstrap(
  db: D1Database,
  context: RequestContext,
  actor: PersonActorLink,
  at: string,
  normalizedMobile: string | null = null,
  demographics: PersonBootstrapDemographics = {},
): PersonBootstrapPlan {
  const personId = createCanonicalId<"person">();
  const canonical: PersonDemographics = {
    fullName: demographics.fullName ?? null,
    gender: demographics.gender ?? null,
    birthYear: demographics.birthYear ?? null,
    birthMonth: demographics.birthMonth ?? null,
    birthDay: demographics.birthDay ?? null,
    birthPrecision: demographics.birthPrecision ?? "UNKNOWN",
  };
  const insertPerson = db.prepare(
    "INSERT INTO persons(id,full_name,gender,birth_year,birth_month,birth_day,birth_precision,mobile,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,?,?,1)",
  ).bind(
    personId, canonical.fullName, canonical.gender, canonical.birthYear, canonical.birthMonth,
    canonical.birthDay, canonical.birthPrecision, normalizedMobile, at, at,
  );
  return {
    personId,
    statements: [
      insertPerson,
      ...preparePersonRoleLink(db, context, actor, personId, at, "PINORIA_PROVISIONING"),
    ],
  };
}

/**
 * Links an existing Person to an existing actor only when the caller has
 * explicitly resolved that identity and authorized both sides. No contact,
 * name or demographic matching is performed here. Actor/Person foreign keys
 * and unique role constraints fail the entire caller's atomic batch on conflict.
 */
export function prepareExplicitPersonRoleLink(
  db: D1Database,
  context: RequestContext,
  actor: PersonActorLink,
  personId: CanonicalId<"person">,
  at: string,
): D1PreparedStatement[] {
  return preparePersonRoleLink(db, context, actor, personId, at, "EXPLICIT_PERSON_RECONCILIATION");
}

function preparePersonRoleLink(
  db: D1Database,
  context: RequestContext,
  actor: PersonActorLink,
  personId: CanonicalId<"person">,
  at: string,
  source: "PINORIA_PROVISIONING" | "EXPLICIT_PERSON_RECONCILIATION",
): D1PreparedStatement[] {
  const sourceType = actor.kind === "STUDENT" ? "STUDENT_PROFILE" : actor.kind === "PARENT" ? "PARENT_USER" : "STAFF_MEMBER";
  const linkSource = actor.kind === "STUDENT"
    ? source === "PINORIA_PROVISIONING" ? "STUDENT_PINORIA_PROVISIONING" : "EXPLICIT_PERSON_RECONCILIATION"
    : actor.kind === "PARENT"
      ? source === "PINORIA_PROVISIONING" ? "PARENT_PINORIA_PROVISIONING" : "EXPLICIT_PERSON_RECONCILIATION"
      : source === "PINORIA_PROVISIONING" ? "STAFF_PINORIA_PROVISIONING" : "EXPLICIT_PERSON_RECONCILIATION";
  const link = actor.kind === "STUDENT"
    ? source === "EXPLICIT_PERSON_RECONCILIATION"
      ? db.prepare("INSERT INTO person_student_profile_explicit_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'EXPLICIT_PERSON_RECONCILIATION',?)").bind(actor.actorId, personId, at)
      : db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,?,?)").bind(actor.actorId, personId, linkSource, at)
    : actor.kind === "PARENT"
      ? db.prepare("INSERT INTO person_parent_user_links(parent_user_id,person_id,link_source,created_at) VALUES(?,?,?,?)").bind(actor.actorId, personId, linkSource, at)
      : db.prepare("INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,?,?)").bind(actor.actorId, personId, linkSource, at);
  const linkAction = actor.kind === "STUDENT" ? "identity.student_person_linked"
    : actor.kind === "PARENT" ? "identity.parent_person_linked" : "identity.staff_person_linked";
  const actorPayload = actor.kind === "STUDENT" ? { studentProfileId: actor.actorId, linkSource }
    : actor.kind === "PARENT" ? { parentUserId: actor.actorId, linkSource }
      : { staffMemberId: actor.actorId, linkSource };

  const statements: D1PreparedStatement[] = [link];
  if (source === "PINORIA_PROVISIONING") {
    statements.unshift(new AuditRepository(db).prepareAppend(identityAudit(
      context, "identity.person_created", "person", personId, { sourceType, sourceId: actor.actorId }, at,
    )));
  }
  statements.push(new AuditRepository(db).prepareAppend(identityAudit(context, linkAction, "person", personId, actorPayload, at)));
  return statements;
}
