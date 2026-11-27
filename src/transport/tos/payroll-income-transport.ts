import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {StaffIncomeService} from "../../modules/workforce/application/staff-income-service";
import {listOwnDailyIncome} from "./payroll-daily-income";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {isCanonicalId,parseCanonicalId} from "../../platform/ids/canonical-id";
import type {DayOfLearningRequest} from "./day-of-learning-transport";

export async function dispatchTosIncomeRequest(env:Env,access:AccessService,
 principal:AccessPrincipal,request:DayOfLearningRequest):
 Promise<{status:number;body:{data:unknown}}|null>{
 const [path]=request.path.replace(/^\/+|\/+$/g,"").split("?",2);
 if(path!=="workforce/payroll/income"&&path!=="workforce/payroll/income/daily")return null;
 if(request.method.toUpperCase()!=="GET")invalid();
 const body=request.body===undefined?{}:request.body;
 if(!body||typeof body!=="object"||Array.isArray(body))invalid();
 const query=body as Record<string,unknown>;
 if(path==="workforce/payroll/income/daily"){
  if(Object.keys(query).some(key=>!["centerId","startDate","endDate"].includes(key)))invalid();
  const centerId=parseCenterId(query.centerId);
  return {status:200,body:{data:await listOwnDailyIncome(env.DB,access,principal,centerId,required(query.startDate),required(query.endDate))}};
 }
 // No caller may choose another staff member, even with a forged identifier.
 if(Object.keys(query).some(key=>!["centerId","limit","offset"].includes(key)))invalid();
 const centerId=parseCenterId(query.centerId);
 const result=await new StaffIncomeService(env.DB,access).list(principal,centerId,
  integer(query.limit,20),integer(query.offset,0));
 return {status:200,body:{data:result}};
}
function parseCenterId(value:unknown){
 const id=required(value);
 if(!isCanonicalId(id))invalid();
 return parseCanonicalId<"center">(id);
}
function required(value:unknown):string{
 if(typeof value!=="string"||!value.trim())invalid();
 return value.trim();
}
function integer(value:unknown,fallback:number):number{
 if(value===undefined||value===null)return fallback;
 if(typeof value!=="number"&&typeof value!=="string")invalid();
 if(typeof value==="string"&&!/^\d{1,6}$/.test(value))invalid();
 const n=Number(value);if(!Number.isSafeInteger(n))invalid();return n;
}
function invalid():never{
 throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid own-income request",
  category:"validation",httpStatus:400});
}
