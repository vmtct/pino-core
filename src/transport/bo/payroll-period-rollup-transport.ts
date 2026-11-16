import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { PayrollPeriodRollupService } from "../../modules/workforce/application/payroll-period-rollup-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import type { BoAccessRequest } from "./bo-transport";

type Result = {status: number; body: {data: unknown}};
const pattern = /^workforce\/payroll\/periods\/([0-9a-f-]{36})\/staff-rollup$/;
const incomePattern = /^workforce\/payroll\/periods\/([0-9a-f-]{36})\/staff\/([0-9a-f-]{36})\/income-history$/;
export async function dispatchPayrollPeriodRollupTransport(env: Env, ctx: RequestContext,
 access: AccessService, principal: AccessPrincipal, request: BoAccessRequest): Promise<Result | null> {
 const [path, search] = request.path.replace(/^\/+|\/+$/g, "").split("?", 2);
 const match = pattern.exec(path ?? "");
 const income = incomePattern.exec(path ?? "");
 if (!match && !income) return null;
 if (request.method.toUpperCase() !== "GET") invalid();
 const query = new URLSearchParams(search ?? "");
 if (query.getAll("centerId").length > 1) invalid();
 const center = query.get("centerId") ?? request.resource?.centerId;
 if (!center) invalid();
 const centerId = parseCanonicalId<"center">(center);
 if (request.resource?.centerId && request.resource.centerId !== centerId) invalid();
 if(income){
  if([...query.keys()].some(k=>!["centerId","limit","offset"].includes(k))||query.getAll("limit").length>1||query.getAll("offset").length>1)invalid();
  const data=await new PayrollPeriodRollupService(env.DB,access).incomeHistory(ctx,principal,centerId,parseCanonicalId<"payroll_period">(income[1]!),parseCanonicalId<"staff_member">(income[2]!),numberParam(query,"limit",10),numberParam(query,"offset",0));
  return {status:200,body:{data}};
 }
 const page = await new PayrollPeriodRollupService(env.DB, access).page(ctx, principal, centerId,
  parseCanonicalId<"payroll_period">(match![1]!), numberParam(query, "limit", 25), numberParam(query, "offset", 0));
 return {status: 200, body: {data: page}};
}
function numberParam(query: URLSearchParams, key: string, fallback: number): number {
 const value = query.get(key);
 if (value === null) return fallback;
 if (!/^(0|[1-9][0-9]*)$/.test(value)) invalid();
 const number = Number(value);
 if (!Number.isSafeInteger(number)) invalid();
 return number;
}
function invalid(): never {throw new DomainError({code: ErrorCode.InvalidInput,
 message: "Invalid payroll period rollup request", category: "validation", httpStatus: 400});}
