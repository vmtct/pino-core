import { createRequestContext } from "../../app/request-context";
import { PinerHandoffService } from "../../modules/identity/application/piner-handoff-service";
import type { PinerHandoffIssuance, PinerHandoffRedemption } from "../../modules/identity/domain/piner-handoff";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";

export interface PinerHandoffIssueRequest {
  parentUserId: string;
  studentProfileId: string;
}
export interface PinerHandoffRedeemRequest { token: string }

type HandoffEnv = Pick<Env, "DB" | "APP_ENV" | "PINER_HANDOFF_BASE_URL">;

export function issueToppiParentHandoff(env: HandoffEnv, request: PinerHandoffIssueRequest): Promise<PinerHandoffIssuance> {
  return service(env).issueToppiParentHandoff(createRequestContext(env.APP_ENV), {
    parentUserId: canonicalId<"parent_user">(request.parentUserId, "Parent"),
    studentProfileId: canonicalId<"student_profile">(request.studentProfileId, "Student"),
  });
}

export function redeemPinerHandoff(env: HandoffEnv, request: PinerHandoffRedeemRequest): Promise<PinerHandoffRedemption> {
  if (!request || typeof request.token !== "string") invalid("Piner handoff token is invalid");
  return service(env).redeemPinerHandoff(createRequestContext(env.APP_ENV), request.token);
}

function service(env: HandoffEnv): PinerHandoffService {
  return new PinerHandoffService(env.DB, env.PINER_HANDOFF_BASE_URL);
}
function canonicalId<TKind extends string>(value: string, label: string) {
  try { return parseCanonicalId<TKind>(value); }
  catch (cause) { throw new DomainError({ code: ErrorCode.InvalidInput, message: `${label} id is invalid`, category: "validation", httpStatus: 400, cause }); }
}
function invalid(message: string): never {
  throw new DomainError({ code: ErrorCode.InvalidInput, message, category: "validation", httpStatus: 400 });
}
