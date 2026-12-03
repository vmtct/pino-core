import { StaffRegistrationService, type StaffRegistrationSubmissionInput } from "../src/app/staff-registration-service";
import type { RequestContext } from "../src/app/request-context";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { parseCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { createTeamRegistrationClient, type TeamRegistrationClient } from "./workforce-onboarding-staging-registration";

interface TargetRow { user_id: string; user_status: string; staff_member_id: string | null; staff_status: string | null }

// No remote connection is opened by importing this helper. Submission uses Team's
// canonical staging transport to StaffRegistrationControlPlane, keeping the password pepper and PII key in Core.
export async function ensureRitualStagingOperator(input: {
  db: D1Database;
  context: RequestContext;
  founder: AccessPrincipal;
  roleId: CanonicalId<"access_role">;
  centerId: CanonicalId<"center">;
  email: string;
  password: string;
  teamStagingUrl: string;
  approveRegistration?: (...args: Parameters<StaffRegistrationService["approve"]>) => Promise<unknown>;
}, registrationClient?: TeamRegistrationClient) {
  const { db, context, founder, roleId, centerId, password } = input;
  assert(context.environment === "staging", "STAGING_OPERATOR_ENVIRONMENT_REQUIRED");
  const email = input.email.trim().toLowerCase();
  assert(email, "STAGING_STAFF_EMAIL_REQUIRED");
  let target = await findTarget(db, email);
  const operatorTransition = target ? "EXISTING" : "MATERIALIZED";
  if (!target) {
    assert(password, "STAGING_STAFF_PASSWORD_REQUIRED");
    assert(input.approveRegistration, "STAGING_CANONICAL_REGISTRATION_APPROVAL_REQUIRED");
    const registration = registrationClient ?? createTeamRegistrationClient(input.teamStagingUrl);
    await materializeOperator(db, registration, context, email, password, centerId, founder, roleId, input.approveRegistration);
    target = await findTarget(db, email);
  }
  assert(target, "STAGING_TOS_OPERATOR_MISSING_AFTER_RECONCILE");
  assert(target.user_status === "active", "STAGING_TOS_OPERATOR_INACTIVE");
  assert(target.staff_member_id && target.staff_status === "active", "STAGING_TOS_OPERATOR_STAFF_INACTIVE");
  return { target, operatorTransition };
}

async function findTarget(db: D1Database, email: string): Promise<TargetRow | null> {
  return db.prepare(`
    SELECT u.id user_id, u.status user_status, u.staff_member_id,
           w.status staff_status
    FROM access_users u
    JOIN access_staff_password_credentials p ON p.user_id=u.id
    LEFT JOIN workforce_staff_members w ON w.id=u.staff_member_id
    WHERE p.login_identifier=?
  `).bind(email).first<TargetRow>();
}

async function materializeOperator(
  db: D1Database,
  registration: TeamRegistrationClient,
  context: RequestContext,
  email: string,
  password: string,
  centerId: CanonicalId<"center">,
  founder: AccessPrincipal,
  roleId: CanonicalId<"access_role">,
  approveRegistration: (...args: Parameters<StaffRegistrationService["approve"]>) => Promise<unknown>,
): Promise<void> {
  assert(password, "STAGING_STAFF_PASSWORD_REQUIRED");
  const service = new StaffRegistrationService(db);
  const before = await registration.status();
  try {
    if (!before.enabled) await service.setIntakeEnabled(context, founder, true);
    const submitted = await registration.submit(operatorSubmission(email, password, centerId));
    assert(submitted.status === "PENDING", "STAGING_OPERATOR_REGISTRATION_SUBMIT_FAILED");
    const pending = await db.prepare(`
      SELECT id, selected_center_id FROM workforce_staff_registration_requests
      WHERE pending_email_key=? AND status='PENDING'
      ORDER BY submitted_at DESC,id DESC LIMIT 1
    `).bind(email).first<{id:string;selected_center_id:string|null}>();
    assert(pending, "STAGING_OPERATOR_REGISTRATION_PENDING_MISSING");
    assert(pending.selected_center_id===centerId, "STAGING_OPERATOR_REGISTRATION_CENTER_MISMATCH");
    await approveRegistration(
      context,
      founder,
      parseCanonicalId<"workforce_staff_registration_request">(pending.id),
      {
        idempotencyKey: `pinoria-ritual-staging-operator-${pending.id}`,
        assignments: [{
          roleId,
          scopeType: "CENTER",
          scopeId: centerId,
        }],
        pinoriaIdentity: { mode: "CREATE_STAFF_ONLY_PERSON" },
      },
    );
  } finally {
    if (!before.enabled) await service.setIntakeEnabled(context, founder, false);
  }
}

// PAP-2273 · Core migration verification and M3 handoff: keep synthetic operator Persons unique under the canonical mobile constraint.
function mobileForOperatorEmail(email: string): string {
  let hash = 2166136261;
  for (const character of email.trim().toLowerCase()) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return `09${String((hash >>> 0) % 100_000_000).padStart(8, "0")}`;
}

function operatorSubmission(email: string, password: string, centerId: CanonicalId<"center">): StaffRegistrationSubmissionInput {
  const front = new Uint8Array([11,12,13,14]).buffer;
  const back = new Uint8Array([21,22,23,24]).buffer;
  return {
    selectedCenterId: centerId,
    displayLabel: "Pinoria Ritual Staging Operator",
    email,
    password,
    mobile: mobileForOperatorEmail(email),
    dateOfBirth: "1995-05-15",
    currentAddress: "Can Tho, Viet Nam",
    governmentIdNumber: "079876543210",
    bankName: "Vietcombank",
    bankAccountNumber: "9876543210",
    bankAccountHolder: "PINORIA STAGING OPERATOR",
    bankBranch: null,
    governmentIdFront: { fileName: "cccd-front.jpg", mimeType: "image/jpeg", byteSize: front.byteLength, body: front },
    governmentIdBack: { fileName: "cccd-back.jpg", mimeType: "image/jpeg", byteSize: back.byteLength, body: back },
  };
}

function assert(value: unknown, code: string): asserts value {
  if (!value) throw new Error(code);
}
