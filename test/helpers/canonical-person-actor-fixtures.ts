import { createCanonicalId, type CanonicalId } from "../../src/platform/ids/canonical-id";

// PAP-2273 · Core migration verification and M3 handoff packet:
// canonical test fixtures create Person and actor rows together without legacy demographic columns.
export type PersonBirthPrecision = "UNKNOWN" | "YEAR_ONLY" | "YEAR_MONTH" | "FULL_DATE";

export function canonicalStudentFixtureStatements(
  db: D1Database,
  input: {
    studentProfileId: CanonicalId<"student_profile">;
    fullName: string;
    birthYear: number | null;
    birthPrecision: PersonBirthPrecision;
    birthMonth?: number | null;
    birthDay?: number | null;
    gender?: "MALE" | "FEMALE" | null;
    mobile?: string | null;
    status?: "ACTIVE" | "INACTIVE" | "ARCHIVED";
    sourceRegistrationId?: CanonicalId<"registration"> | null;
    createdAt: string;
    updatedAt?: string;
    version?: number;
  },
): { personId: CanonicalId<"person">; statements: D1PreparedStatement[] } {
  const personId = createCanonicalId<"person">();
  const updatedAt = input.updatedAt ?? input.createdAt;
  const version = input.version ?? 1;
  return {
    personId,
    statements: [
      db.prepare(
        "INSERT INTO persons(id,full_name,gender,birth_year,birth_month,birth_day,birth_precision,mobile,created_at,updated_at,version) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
      ).bind(
        personId, input.fullName, input.gender ?? null, input.birthYear, input.birthMonth ?? null,
        input.birthDay ?? null, input.birthPrecision, input.mobile ?? null, input.createdAt, updatedAt, version,
      ),
      db.prepare(
        "INSERT INTO student_profiles(id,status,source_registration_id,created_at,updated_at,version) VALUES(?,?,?,?,?,?)",
      ).bind(input.studentProfileId, input.status ?? "ACTIVE", input.sourceRegistrationId ?? null, input.createdAt, updatedAt, version),
      db.prepare(
        "INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)",
      ).bind(input.studentProfileId, personId, input.createdAt),
    ],
  };
}

export function canonicalParentFixtureStatements(
  db: D1Database,
  input: {
    parentUserId: CanonicalId<"parent_user">;
    fullName: string;
    mobile?: string | null;
    status?: "ACTIVE" | "INACTIVE" | "ARCHIVED";
    createdAt: string;
    updatedAt?: string;
    version?: number;
  },
): { personId: CanonicalId<"person">; statements: D1PreparedStatement[] } {
  const personId = createCanonicalId<"person">();
  const updatedAt = input.updatedAt ?? input.createdAt;
  const version = input.version ?? 1;
  return {
    personId,
    statements: [
      db.prepare(
        "INSERT INTO persons(id,full_name,gender,birth_year,birth_month,birth_day,birth_precision,mobile,created_at,updated_at,version) VALUES(?,?,NULL,NULL,NULL,NULL,'UNKNOWN',?,?,?,?)",
      ).bind(personId, input.fullName, input.mobile ?? null, input.createdAt, updatedAt, version),
      db.prepare(
        "INSERT INTO parent_users(id,status,created_at,updated_at,version) VALUES(?,?,?,?,?)",
      ).bind(input.parentUserId, input.status ?? "ACTIVE", input.createdAt, updatedAt, version),
      db.prepare(
        "INSERT INTO person_parent_user_links(parent_user_id,person_id,link_source,created_at) VALUES(?,?,'PARENT_PINORIA_PROVISIONING',?)",
      ).bind(input.parentUserId, personId, input.createdAt),
    ],
  };
}
