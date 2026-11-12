import type { RequestContext } from "../../../app/request-context";
import { ParentAuthService } from "../../../modules/identity/application/parent-auth-service";
import { ParentPinService } from "../../../modules/identity/application/parent-pin-service";
import type { ParentOtpDeliveryPort } from "../../../modules/identity/application/parent-otp-delivery-port";
import { createZaloParentOtpDeliveryAdapter } from "../../../integrations/zalo-oa/zalo-parent-otp-composition";
import { ParentStudentAccessService } from "../../../modules/identity/application/parent-student-access-service";
import { ParentUserService } from "../../../modules/identity/application/parent-user-service";
import type { ParentAuthChallengeHandle } from "../../../modules/identity/domain/parent-auth";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import { commandReplayEvidence } from "../../command-replay-evidence";
import { MemberPrincipalResolver } from "../../member/member-principal";
import { boundedObjectBody, exactKeys } from "../bounded-json-body";

const CHALLENGE_PATH = "/v1/parent-auth/challenges";
// Piner routes are NOT connected to the public Core router or default member transport.
// Only a future guarded member-service binding can supply pinerOtpEnabled + scoped auth.
const PINER_CHALLENGE_PATH = "/v1/piner-auth/challenges";
const PIN_LOGIN_PATH = "/v1/parent-auth/pin/login";
const PIN_CHANGE_PATH = "/v1/parent-auth/pin/change";
const SESSION_PATH = "/v1/member/session";
const LOGOUT_PATH = "/v1/member/session/logout";
const STUDENTS_PATH = "/v1/member/students";
const MAX_AUTH_BODY_BYTES = 4_096;

type ParentMemberAuthEnv = Pick<Env, "DB" | "APP_ENV" | "PARENT_PIN_PEPPER">;
// Optional secret-backed private Piner Staging ingress; all gates default OFF.
type PrivatePinerEnv = ParentMemberAuthEnv & {
  PINER_OTP_PRIVATE_STAGING_ENABLED?: string;
  PINER_AUTH_CORE_SERVICE_KEY?: string;
  PINER_ZBS_AUTH_G4_SEND_ENABLED?: string;
  PINER_ZBS_AUTH_TEST_PHONE?: string;
  ZALO_APP_ID?: string;
  ZALO_APP_SECRET?: string;
  ZALO_TOKEN_ENCRYPTION_KEY?: string;
  ZALO_PARENT_OTP_TEMPLATE_ID?: string;
};

export interface ParentMemberAuthDependencies {
  auth: ParentAuthService;
  pin?: ParentPinService;
  parents: ParentUserService;
  students: ParentStudentAccessService;
  clock: () => Date;
  /** Explicit internal member-boundary opt-in; never set on the public Core router. */
  pinerOtpEnabled?: true;
}

export async function parentMemberAuth(
  request: Request,
  env: ParentMemberAuthEnv,
  context: RequestContext,
  dependencies?: ParentMemberAuthDependencies,
): Promise<Response | null> {
  const url = new URL(request.url);
  const verifyMatch = /^\/v1\/parent-auth\/challenges\/([0-9a-f-]{36})\/verify$/.exec(url.pathname);
  const pinerVerifyMatch = new RegExp("^/v1/piner-auth/challenges/([0-9a-f-]{36})/verify$").exec(url.pathname);
  const isPinerOtp = url.pathname === PINER_CHALLENGE_PATH || Boolean(pinerVerifyMatch);
  const studentMatch = /^\/v1\/member\/students\/([0-9a-f-]{36})$/.exec(url.pathname);
  const matched = url.pathname === CHALLENGE_PATH || Boolean(verifyMatch) || isPinerOtp
    || url.pathname === PIN_LOGIN_PATH || url.pathname === PIN_CHANGE_PATH
    || url.pathname === SESSION_PATH || url.pathname === LOGOUT_PATH
    || url.pathname === STUDENTS_PATH || Boolean(studentMatch);
  if (!matched) return null;
  // Default public/member route stays 404 until trusted secret-backed Staging opt-in.
  const privateDependencies = isPinerOtp && !dependencies
    ? await privatePinerStagingDependencies(request, env, context)
    : null;
  const pinerServices = dependencies ?? privateDependencies;
  if (isPinerOtp && (pinerServices?.pinerOtpEnabled !== true || !pinerServices.auth.usesPinerOtpPolicy())) return null;

  if (!dependencies && (url.pathname === CHALLENGE_PATH || verifyMatch)) {
    return json({ error: { code: ErrorCode.ParentOtpLoginRetired, message: "Parent OTP login is no longer available" } }, 410);
  }

  const services = dependencies ?? privateDependencies ?? defaultDependencies(env);
  const effectiveAt = services.clock().toISOString();

  if (url.pathname === PIN_LOGIN_PATH && request.method === "POST") {
    const body = await boundedObjectBody(request, MAX_AUTH_BODY_BYTES);
    exactKeys(body, ["identifierType", "identifierValue", "pin"]);
    loginIdentifierType(body.identifierType);
    const result = await requirePinService(services).login(context, {
      identifierType: "PHONE",
      identifierValue: boundedString(body.identifierValue, 32),
      pin: parentPin(body.pin),
      effectiveAt,
    });
    if (result.authState === "PIN_CHANGE_REQUIRED") return json({ data: result });
    return json({ data: { authState: result.authState, token: result.token, tokenType: "Bearer", expiresAt: result.expiresAt } });
  }

  if (url.pathname === PIN_CHANGE_PATH && request.method === "POST") {
    const body = await boundedObjectBody(request, MAX_AUTH_BODY_BYTES);
    exactKeys(body, ["newPin"]);
    const result = await requirePinService(services).changePin(context, bearerToken(request.headers.get("authorization")), parentPin(body.newPin), effectiveAt);
    return json({ data: { authState: "AUTHENTICATED", token: result.token, tokenType: "Bearer", expiresAt: result.expiresAt } });
  }

  if ((url.pathname === CHALLENGE_PATH || url.pathname === PINER_CHALLENGE_PATH) && request.method === "POST") {
    if (env.APP_ENV !== "development" && services.auth.usesDevelopmentOnlyDelivery()) deliveryUnavailable();
    const body = await boundedObjectBody(request, MAX_AUTH_BODY_BYTES);
    exactKeys(body, ["identifierType", "identifierValue"]);
    loginIdentifierType(body.identifierType);
    const contactValue = boundedString(body.identifierValue, 320);
    try {
      const result = await services.auth.startParentAuthChallenge(context, {
        identifierType: "PHONE",
        contactValue,
        effectiveAt,
      });
      return acceptedChallenge(env, services.auth, result);
    } catch (error) {
      const result = deliveryFailureHandle(error);
      if (result) return acceptedChallenge(env, services.auth, result);
      throw error;
    }
  }

  if ((verifyMatch || pinerVerifyMatch) && request.method === "POST") {
    const body = await boundedObjectBody(request, MAX_AUTH_BODY_BYTES);
    exactKeys(body, ["otp"]);
    const challengeId = canonicalId<"parent_auth_challenge">((verifyMatch ?? pinerVerifyMatch)![1]!);
    try {
      const result = await services.auth.verifyParentAuthChallenge(context, {
        challengeId,
        otpCode: otp(body.otp),
        effectiveAt,
      });
      return json({ data: { token: result.token, tokenType: "Bearer", expiresAt: result.expiresAt } });
    } catch (error) { mapChallengeFailure(error); }
  }

  const resolver = new MemberPrincipalResolver(services.auth, services.students);
  const member = await resolver.resolve(request, context, effectiveAt);

  if (url.pathname === SESSION_PATH && request.method === "GET") {
    const [session, parent] = await Promise.all([
      services.auth.getParentSessionSummary(member.principal),
      services.parents.get(member.principal.parentUserId),
    ]);
    if (!parent || parent.status !== "ACTIVE") memberAuthRequired();
    return json({
      data: {
        principalType: member.principal.principalType,
        parent: { id: parent.id, displayName: parent.displayName },
        session: { id: session.sessionId, issuedAt: session.issuedAt, expiresAt: session.expiresAt, ...(session.selectedStudentId ? { selectedStudentId: session.selectedStudentId } : {}) },
      },
    });
  }

  if (url.pathname === LOGOUT_PATH && request.method === "POST") {
    await assertEmptyRequestBody(request);
    const replay = await commandReplayEvidence({
      method: request.method,
      path: url.pathname,
      idempotencyKey: request.headers.get("Idempotency-Key"),
      body: {},
    });
    await services.auth.revokeParentSession(member.context, member.principal, {
      ...replay,
      effectiveAt,
      reason: "Parent logout",
    });
    return json({ data: { revoked: true } });
  }

  if (url.pathname === STUDENTS_PATH && request.method === "GET") {
    const students = await services.students.listStudentsAccessibleToParent(member.principal.parentUserId, effectiveAt);
    return json({ data: students });
  }

  if (studentMatch && request.method === "GET") {
    const student = await resolver.requireStudent(member.principal, canonicalId<"student_profile">(studentMatch[1]!), effectiveAt);
    return json({ data: student });
  }

  methodNotAllowed();
}

/** Only a trusted private Piner Staging service binding may pass this gate. */
export async function pinerPrivateIngressAllowed(
  request: Request,
  env: Pick<PrivatePinerEnv, "APP_ENV" | "PINER_OTP_PRIVATE_STAGING_ENABLED" | "PINER_AUTH_CORE_SERVICE_KEY">,
): Promise<boolean> {
  if (env.APP_ENV !== "staging" || env.PINER_OTP_PRIVATE_STAGING_ENABLED !== "true") return false;
  const expected = env.PINER_AUTH_CORE_SERVICE_KEY;
  const supplied = request.headers.get("x-piner-core-service-key");
  if (!expected || !supplied || expected.length < 32 || expected.length > 512
    || supplied.length !== expected.length) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
    crypto.subtle.digest("SHA-256", encoder.encode(supplied)),
  ]);
  let difference = 0;
  const left = new Uint8Array(a), right = new Uint8Array(b);
  for (let i = 0; i < left.length; i += 1) difference |= left[i]! ^ right[i]!;
  return difference === 0;
}

async function privatePinerStagingDependencies(
  request: Request,
  env: PrivatePinerEnv,
  context: RequestContext,
): Promise<ParentMemberAuthDependencies | null> {
  if (!await pinerPrivateIngressAllowed(request, env)) return null;
  // Do not alter or bypass the global shared-Staging SpeedSMS/Zalo egress guard.
  // Independent Piner G4 send gate accepts only the exact configured test recipient.
  const clock = () => new Date();
  const delivery: ParentOtpDeliveryPort = {
    async deliver(input) {
      const allowedPhone = env.PINER_ZBS_AUTH_TEST_PHONE;
      if (env.PINER_ZBS_AUTH_G4_SEND_ENABLED !== "true"
        || typeof allowedPhone !== "string"
        || !/^\+84[35789]\d{8}$/.test(allowedPhone)
        || input.destination !== allowedPhone) deliveryUnavailable();
      await createZaloParentOtpDeliveryAdapter({
        db: env.DB,
        context,
        config: {
          appId: env.ZALO_APP_ID,
          appSecret: env.ZALO_APP_SECRET,
          tokenEncryptionKey: env.ZALO_TOKEN_ENCRYPTION_KEY,
          templateId: env.ZALO_PARENT_OTP_TEMPLATE_ID,
        },
        clock,
      }).deliver(input);
    },
  };
  return {
    auth: new ParentAuthService(env.DB, delivery, clock, "PINER_OTP"),
    parents: new ParentUserService(env.DB, clock),
    students: new ParentStudentAccessService(env.DB),
    clock,
    pinerOtpEnabled: true,
  };
}

function defaultDependencies(env: ParentMemberAuthEnv): ParentMemberAuthDependencies {
  const clock = () => new Date();
  const delivery: ParentOtpDeliveryPort = { deliver: () => { deliveryUnavailable(); } };
  return {
    auth: new ParentAuthService(env.DB, delivery, clock),
    ...(env.PARENT_PIN_PEPPER ? { pin: new ParentPinService(env.DB, env.PARENT_PIN_PEPPER, clock) } : {}),
    parents: new ParentUserService(env.DB, clock),
    students: new ParentStudentAccessService(env.DB),
    clock,
  };
}

async function assertEmptyRequestBody(request: Request): Promise<void> {
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > 0) invalid("Logout request body must be empty");
  if (!request.body) return;
  const reader = request.body.getReader();
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) return;
    if (chunk.value.byteLength > 0) {
      await reader.cancel();
      invalid("Logout request body must be empty");
    }
  }
}

function mapChallengeFailure(error: unknown): never {
  if (error instanceof DomainError && (
    error.code === ErrorCode.ParentAuthChallengeInvalid
    || error.code === ErrorCode.ParentAuthChallengeExpired
    || error.code === ErrorCode.ParentAuthChallengeAttemptsExceeded
    || error.code === ErrorCode.ParentAuthRetryRequiresNewChallenge
  )) {
    throw new DomainError({
      code: ErrorCode.ParentAuthChallengeInvalid,
      message: "Parent authentication challenge is invalid or unusable",
      category: "unauthorized",
      httpStatus: 401,
    });
  }
  throw error;
}

function loginIdentifierType(value: unknown): asserts value is "PHONE" {
  if (value !== "PHONE") invalid("Parent authentication supports PHONE only");
}
function boundedString(value: unknown, maximumLength: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > maximumLength) invalid("Identifier value is invalid");
  return value;
}
function otp(value: unknown): string {
  if (typeof value !== "string" || !/^\d{6}$/.test(value)) invalid("OTP must contain exactly six decimal digits");
  return value;
}
function parentPin(value: unknown): string {
  if (typeof value !== "string" || !/^\d{6}$/.test(value)) invalid("PIN must contain exactly six decimal digits");
  return value;
}
function bearerToken(value: string | null): string {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(value ?? "");
  if (!match) throw new DomainError({ code: ErrorCode.ParentPinChangeAuthorizationInvalid, message: "PIN change authorization is invalid", category: "unauthorized", httpStatus: 401 });
  return match[1]!;
}
function requirePinService(services: ParentMemberAuthDependencies): ParentPinService {
  if (!services.pin) throw new DomainError({ code: ErrorCode.ParentPinConfigurationUnavailable, message: "Parent PIN authentication is unavailable", category: "infrastructure", httpStatus: 503 });
  return services.pin;
}
function canonicalId<T extends string>(value: string) {
  try { return parseCanonicalId<T>(value); } catch (cause) { invalid("Canonical ID is invalid", cause); }
}
function invalid(message: string, cause?: unknown): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400, ...(cause === undefined ? {} : { cause }) });
}
function memberAuthRequired(): never {
  throw new DomainError({ code: ErrorCode.ParentAuthSessionInvalid, message: "Member authentication is required", category: "unauthorized", httpStatus: 401 });
}
function deliveryUnavailable(): never {
  throw new DomainError({ code: ErrorCode.ParentAuthDeliveryFailed, message: "Parent authentication delivery is unavailable", category: "infrastructure", httpStatus: 503 });
}
function deliveryFailureHandle(error: unknown): ParentAuthChallengeHandle | null {
  if (!(error instanceof DomainError) || error.code !== ErrorCode.ParentAuthDeliveryFailed) return null;
  const challengeId = error.details?.challengeId;
  const expiresAt = error.details?.expiresAt;
  if (typeof challengeId !== "string" || typeof expiresAt !== "string") throw error;
  return { challengeId: canonicalId<"parent_auth_challenge">(challengeId), expiresAt };
}
function acceptedChallenge(env: ParentMemberAuthEnv, auth: ParentAuthService, result: ParentAuthChallengeHandle): Response {
  const developmentOtp = env.APP_ENV === "development" && auth.usesDevelopmentOnlyDelivery()
    ? auth.developmentOtpFor(result.challengeId)
    : null;
  return json({ data: {
    challengeId: result.challengeId,
    expiresAt: result.expiresAt,
    ...(developmentOtp === null ? {} : { developmentOtp }),
  } }, 202);
}
function methodNotAllowed(): never {
  throw new DomainError({ code: ErrorCode.MethodNotAllowed, message: "Method is not allowed for this Parent/member route", category: "validation", httpStatus: 405 });
}
function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
