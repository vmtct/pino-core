import { asParentRequestContext, type RequestContext } from "../../app/request-context";
import type { ParentAuthService } from "../../modules/identity/application/parent-auth-service";
import type { ParentStudentAccessService } from "../../modules/identity/application/parent-student-access-service";
import type { AccessibleStudentSummary, ParentPrincipal } from "../../modules/identity/domain/parent-auth";
import type { StudentProfileId } from "../../modules/identity/domain/student-profile";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";

export interface AuthenticatedMemberRequest {
  principal: ParentPrincipal;
  context: RequestContext;
}

export class MemberPrincipalResolver {
  constructor(
    private readonly auth: Pick<ParentAuthService, "validateParentSession">,
    private readonly students: Pick<ParentStudentAccessService, "requireParentCanAccessStudent">,
  ) {}

  async resolve(request: Request, context: RequestContext, effectiveAt: string): Promise<AuthenticatedMemberRequest> {
    const token = bearerToken(request.headers.get("authorization"));
    let principal: ParentPrincipal;
    try { principal = await this.auth.validateParentSession(token, effectiveAt); }
    catch (error) { mapMemberAuthenticationFailure(error); }
    return {
      principal,
      context: asParentRequestContext(context, { actorId: principal.parentUserId, sessionId: principal.sessionId }),
    };
  }

  async requireStudent(principal: ParentPrincipal, studentProfileId: StudentProfileId, effectiveAt: string): Promise<AccessibleStudentSummary> {
    return this.students.requireParentCanAccessStudent(principal.parentUserId, studentProfileId, effectiveAt);
  }
}

function bearerToken(value: string | null): string {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(value ?? "");
  if (!match) memberAuthRequired();
  return match[1]!;
}

function mapMemberAuthenticationFailure(error: unknown): never {
  if (error instanceof DomainError && (
    error.code === ErrorCode.ParentAuthSessionInvalid
    || error.code === ErrorCode.ParentAuthSessionExpired
    || error.code === ErrorCode.ParentAuthSessionRevoked
  )) memberAuthRequired();
  throw error;
}

function memberAuthRequired(): never {
  throw new DomainError({
    code: ErrorCode.ParentAuthSessionInvalid,
    message: "Member authentication is required",
    category: "unauthorized",
    httpStatus: 401,
  });
}
