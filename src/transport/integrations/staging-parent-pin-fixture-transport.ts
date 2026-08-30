import { createRequestContext } from "../../app/request-context";
import { AccessService } from "../../modules/access-control/application/access-service";
import { getPermissionDefinition } from "../../modules/access-control/domain/permission-registry";
import type { VerifiedAccessIdentity } from "../../modules/access-control/domain/types";
import { ParentPinService } from "../../modules/identity/application/parent-pin-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId } from "../../platform/ids/canonical-id";

const FIXTURE_PARENT_USER_ID = "019d2000-0002-7000-8000-000000000001";
const FIXTURE_PHONE = "0900000123";
const FIXTURE_USER_ID = "019d2000-0020-7000-8000-000000000001";
const FIXTURE_IDENTITY_ID = "019d2000-0021-7000-8000-000000000001";
const FIXTURE_ROLE_ID = "019d2000-0022-7000-8000-000000000001";
const FIXTURE_ASSIGNMENT_ID = "019d2000-0023-7000-8000-000000000001";
const FIXTURE_SUBJECT = "toppi-parent-pin-staging-fixture";
const FIXTURE_EMAIL = "toppi-parent-pin-fixture@staging.pino.invalid";

export interface StagingParentPinFixtureRequest {
  parentUserId: string;
}
export interface StagingParentPinFixtureResponse {
  parentUserId: string;
  phone: string;
  temporaryPin: string;
  expiresAt: string;
  credentialVersion: number;
}

export async function resetStagingParentPinFixture(
  env: Env,
  input: StagingParentPinFixtureRequest,
): Promise<StagingParentPinFixtureResponse> {
  if (env.APP_ENV !== "staging") fixtureUnavailable();
  if (input.parentUserId !== FIXTURE_PARENT_USER_ID) fixtureUnavailable();
  if (!env.PARENT_PIN_PEPPER) configurationUnavailable();

  const baseContext = createRequestContext(env.APP_ENV);
  await fixtureStage("permissions", () => ensureFixturePermissions(env.DB));
  await fixtureStage("access_seed", () => ensureFixtureAccess(env.DB));

  const access = new AccessService(env.DB);
  const principal = await fixtureStage("principal", () => access.resolvePrincipal(fixtureIdentity()));
  await fixtureStage("authorization", async () => {
    await access.authorizeSurface(principal, "BO", {});
    await access.authorize(principal, "identity.parent_pin.manage", {});
  });
  const context = {
    ...baseContext,
    actor: {
      actorType: "user" as const,
      actorId: principal.userId,
      subject: principal.externalSubject,
      email: principal.email,
    },
  };
  const result = await fixtureStage("pin_reset", () => new ParentPinService(env.DB, env.PARENT_PIN_PEPPER!).resetParentPin(
    context,
    parseCanonicalId<"parent_user">(FIXTURE_PARENT_USER_ID),
  ));

  return {
    parentUserId: FIXTURE_PARENT_USER_ID,
    phone: FIXTURE_PHONE,
    temporaryPin: result.temporaryPin,
    expiresAt: result.expiresAt,
    credentialVersion: result.credentialVersion,
  };
}

function fixtureIdentity(): VerifiedAccessIdentity {
  return {
    provider: "cloudflare_access",
    subject: FIXTURE_SUBJECT,
    email: FIXTURE_EMAIL,
    issuer: "staging-fixture",
    audience: ["pino-core-staging"],
    expiresAt: Math.floor(Date.now() / 1000) + 300,
  };
}

async function ensureFixturePermissions(db: D1Database): Promise<void> {
  const at = new Date().toISOString();
  for (const key of ["team.bo.access", "identity.parent_pin.manage"] as const) {
    const definition = getPermissionDefinition(key);
    if (!definition) throw new Error(`missing canonical permission ${key}`);
    const id = createCanonicalId<"access_permission">();
    await db.prepare(`INSERT INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(permission_key) DO NOTHING`)
      .bind(id, definition.key, definition.domain, definition.displayLabel, definition.description, definition.accessKind, definition.surfaceApplicability, JSON.stringify(definition.allowedScopes), definition.contextualPolicy, at, at).run();
    const row = await db.prepare(`SELECT domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,contextual_policy FROM access_permissions WHERE permission_key=?`)
      .bind(key).first<Record<string, string | null>>();
    if (!row || row.domain !== definition.domain || row.display_label !== definition.displayLabel || row.description !== definition.description || row.access_kind !== definition.accessKind || row.surface_applicability !== definition.surfaceApplicability || row.allowed_scopes_json !== JSON.stringify(definition.allowedScopes) || row.contextual_policy !== definition.contextualPolicy) throw new Error(`canonical permission drift ${key}`);
  }
}

async function ensureFixtureAccess(db: D1Database): Promise<void> {
  const at = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at,suspended_at,suspension_reason)
      VALUES(?,NULL,'active',?,?,NULL,NULL)
      ON CONFLICT(id) DO UPDATE SET status='active',updated_at=excluded.updated_at,suspended_at=NULL,suspension_reason=NULL`)
      .bind(FIXTURE_USER_ID, at, at),
    db.prepare(`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at)
      VALUES(?,?,'cloudflare_access',?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET provider_subject=excluded.provider_subject,normalized_email=excluded.normalized_email,bound_at=excluded.bound_at`)
      .bind(FIXTURE_IDENTITY_ID, FIXTURE_USER_ID, FIXTURE_SUBJECT, FIXTURE_EMAIL, at, at),
    db.prepare(`INSERT INTO access_roles(id,role_key,display_name,role_type,status,description,created_at,updated_at,archived_at)
      VALUES(?, 'staging-parent-pin-fixture','Staging Parent PIN Fixture','custom','active','Synthetic staging-only Parent PIN fixture actor',?,?,NULL)
      ON CONFLICT(id) DO UPDATE SET status='active',updated_at=excluded.updated_at,archived_at=NULL`)
      .bind(FIXTURE_ROLE_ID, at, at),
  ]);
  await db.batch([
    db.prepare(`INSERT OR IGNORE INTO access_role_permissions(role_id,permission_id,granted_at)
      SELECT ?,id,? FROM access_permissions WHERE permission_key='team.bo.access'`)
      .bind(FIXTURE_ROLE_ID, at),
    db.prepare(`INSERT OR IGNORE INTO access_role_permissions(role_id,permission_id,granted_at)
      SELECT ?,id,? FROM access_permissions WHERE permission_key='identity.parent_pin.manage'`)
      .bind(FIXTURE_ROLE_ID, at),
    db.prepare(`INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,effective_until,status,created_at,created_by_user_id,removed_at,removed_by_user_id)
      VALUES(?,?,?,'GLOBAL',NULL,?,NULL,'active',?,NULL,NULL,NULL)
      ON CONFLICT(id) DO UPDATE SET status='active',effective_until=NULL,removed_at=NULL,removed_by_user_id=NULL`)
      .bind(FIXTURE_ASSIGNMENT_ID, FIXTURE_USER_ID, FIXTURE_ROLE_ID, at, at),
  ]);
}

async function fixtureStage<T>(stage: string, operation: () => Promise<T>): Promise<T> {
  try { return await operation(); }
  catch { throw new Error(`STAGING_PARENT_PIN_FIXTURE_${stage.toUpperCase()}`); }
}

function fixtureUnavailable(): never {
  throw new DomainError({
    code: ErrorCode.NotFound,
    message: "Staging Parent PIN fixture is unavailable",
    category: "not_found",
    httpStatus: 404,
  });
}

function configurationUnavailable(): never {
  throw new DomainError({
    code: ErrorCode.ParentPinConfigurationUnavailable,
    message: "Parent PIN authentication is unavailable",
    category: "infrastructure",
    httpStatus: 503,
  });
}
