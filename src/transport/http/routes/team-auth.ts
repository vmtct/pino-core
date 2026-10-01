import type { RequestContext } from "../../../app/request-context";
import { StaffPasswordService } from "../../../modules/access-control/application/staff-password-service";
import { ensureFounderLocalPasswordBootstrap, recoverFounderLocalPasswordIfRequested } from "../../../modules/access-control/application/bootstrap";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { boundedObjectBody, exactKeys } from "../bounded-json-body";

const LOGIN_PATH = "/v1/team-auth/password/login";
const CHANGE_PASSWORD_PATH = "/v1/team-auth/password/change";
const SESSION_PATH = "/v1/team-auth/session";
const LOGOUT_PATH = "/v1/team-auth/logout";
const MAX_AUTH_BODY_BYTES = 4_096;

type TeamAuthEnv = Pick<Env, "DB" | "STAFF_PASSWORD_PEPPER"> & {
  PINO_BOOTSTRAP_FOUNDER_EMAIL?: string;
  PINO_BOOTSTRAP_FOUNDER_PASSWORD?: string;
  PINO_FOUNDER_RECOVERY_PASSWORD?: string;
  PINO_FOUNDER_RECOVERY_REF?: string;
};

export async function teamAuth(
  request: Request,
  env: TeamAuthEnv,
  context: RequestContext,
): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (path !== LOGIN_PATH && path !== CHANGE_PASSWORD_PATH && path !== SESSION_PATH && path !== LOGOUT_PATH) return null;
  const service = new StaffPasswordService(env.DB, requiredPepper(env.STAFF_PASSWORD_PEPPER));

  if (path === LOGIN_PATH && request.method === "POST") {
    await ensureFounderLocalPasswordBootstrap(
      env.DB,
      context,
      env.PINO_BOOTSTRAP_FOUNDER_EMAIL,
      env.PINO_BOOTSTRAP_FOUNDER_PASSWORD,
      env.STAFF_PASSWORD_PEPPER,
    );
    const body = await boundedObjectBody(request, MAX_AUTH_BODY_BYTES);
    exactKeys(body, ["email", "password"]);
    const input = {
      loginIdentifier: boundedString(body.email, 320),
      password: boundedString(body.password, 128, false),
    };
    await recoverFounderLocalPasswordIfRequested(
      env.DB, context, input, env.PINO_FOUNDER_RECOVERY_PASSWORD, env.PINO_FOUNDER_RECOVERY_REF, env.STAFF_PASSWORD_PEPPER,
    );
    const result = await service.login(context, input);
    return json({
      data: {
        token: result.token,
        tokenType: "Bearer",
        expiresAt: result.expiresAt,
        userId: result.principal.userId,
        staffMemberId: result.principal.staffMemberId,
        email: result.principal.email,
        passwordChangeRequired: result.passwordChangeRequired,
      },
    });
  }

  if (path === CHANGE_PASSWORD_PATH && request.method === "POST") {
    const token = bearerToken(request.headers.get("authorization"));
    const body = await boundedObjectBody(request, MAX_AUTH_BODY_BYTES);
    exactKeys(body, ["password"]);
    const result = await service.changePassword(context, token, boundedString(body.password, 128, false));
    return json({ data: { token: result.token, tokenType: "Bearer", expiresAt: result.expiresAt,
      userId: result.principal.userId, staffMemberId: result.principal.staffMemberId,
      email: result.principal.email, passwordChangeRequired: false } });
  }

  if (path === SESSION_PATH && request.method === "GET") {
    const status = await service.status(bearerToken(request.headers.get("authorization")));
    return json({
      data: {
        userId: status.principal.userId,
        staffMemberId: status.principal.staffMemberId,
        email: status.principal.email,
        authenticationMethod: "PASSWORD",
        passwordChangeRequired: status.passwordChangeRequired,
      },
    });
  }

  if (path === LOGOUT_PATH && request.method === "POST") {
    const token = bearerToken(request.headers.get("authorization"));
    await service.revoke(token);
    return json({ data: { revoked: true } });
  }

  throw new DomainError({
    code: ErrorCode.MethodNotAllowed,
    message: "Team authentication method is not allowed",
    category: "validation",
    httpStatus: 405,
  });
}

function boundedString(value: unknown, max: number, trim = true): string {
  if (typeof value !== "string") invalid("Required string is missing");
  const result = trim ? value.trim() : value;
  if (!result || result.length > max) invalid("Required string is invalid");
  return result;
}

function bearerToken(header: string | null): string {
  const match = /^Bearer\s+([^\s]+)$/i.exec(header?.trim() ?? "");
  if (!match) unauthorized();
  return match[1]!;
}

function requiredPepper(value: string | undefined): string {
  if (!value?.trim()) throw new DomainError({
    code: ErrorCode.AccessStaffPasswordConfigurationUnavailable,
    message: "Staff password authentication is unavailable",
    category: "infrastructure",
    httpStatus: 503,
  });
  return value.trim();
}

function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 });
}

function unauthorized(): never {
  throw new DomainError({
    code: ErrorCode.AccessStaffPasswordSessionInvalid,
    message: "Staff session is invalid or expired",
    category: "unauthorized",
    httpStatus: 401,
  });
}

function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { "cache-control": "no-store" } });
}
