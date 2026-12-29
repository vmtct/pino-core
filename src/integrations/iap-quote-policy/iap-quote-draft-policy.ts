import type { CanonicalQuoteDraft, QuoteDraftPolicy } from "../../modules/acquisition/application/quote-draft-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { validateDraft, pathFor } from "./canon/quote-manager.mjs";
import { familyQuote, FAMILY_VERSION } from "./canon/family-policy.mjs";
import { todayICT } from "./canon/payment-policy.js";
import manifest from "./manifest.json";

type Context = Parameters<QuoteDraftPolicy["validate"]>[1];
type Json = CanonicalQuoteDraft["payload"];
type BoundRecipient = Readonly<{parentName:string|null;learnerName:string;earlyRenewal:boolean;earlyRenewalDeadline:string}>;
/** Identity-owned provider must resolve actual current labels and renewal eligibility.
 * Not a browser field; no fallback to a fabricated identity, date or renewal grant.
 * M2A current recipient fence proves exactly one learner; multi-learner transport remains held. */
export interface IapQuoteIdentityBinding {
 resolve(context:Context):Promise<BoundRecipient|null>;
}
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid or incomplete quote policy input",category:"validation",httpStatus:400});};
const unavailable=():never=>{throw new DomainError({code:ErrorCode.Conflict,message:"Quote policy or identity binding unavailable",category:"conflict",httpStatus:409});};
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const exact=(v:unknown,keys:readonly string[]):Record<string,unknown>=>{
 if(!object(v)||Object.keys(v).length!==keys.length||!keys.every(k=>Object.hasOwn(v,k)))return invalid();
 return v;
};
const version=FAMILY_VERSION+"@"+manifest.sourceRevision;
const allowedPrograms=["AC","PH","LP","LP_PLUS","MYTIME"] as const;
/** Immutable versioned IAP source adapter. Only validates draft and existing
 * approved AC fixture choices. No issuance, commercial activation or price response.
 * Separate data binding and transport admission required before use on Staging. */
export class IapQuoteDraftPolicy implements QuoteDraftPolicy {
 constructor(private readonly identities:IapQuoteIdentityBinding){}
 async validate(input:unknown,context:Context):Promise<CanonicalQuoteDraft>{
  const body=exact(input,["firstDue","lines"]);
  if(!Array.isArray(body.lines)||body.lines.length!==1)return invalid();
  const line=exact(body.lines[0],["program","pathId","position","start","end","weekdays","courseCount","installments","benefit"]);
  if(typeof line.program!=="string"||!allowedPrograms.some(p=>p===line.program))return invalid();
  const identity=await this.identities.resolve(context);
  if(!identity)return unavailable();
  const asOf=todayICT(context.at);
  if(context.recipient.mode==="INDEPENDENT_MYTIME"&&line.program!=="MYTIME")return invalid();
  const consultation=line.program!=="AC";
  // Unpriced consultation is persisted as a distinct explicit shape, not a fake IAP price.
  if(consultation){
   if(line.pathId!==null||line.position!==null||line.start!==""||line.end!==""||!Array.isArray(line.weekdays)||line.weekdays.length!==0||line.courseCount!==null||line.installments!==null||line.benefit!==null||body.firstDue!==null)return invalid();
   return {policyVersion:version,payload:{consultationOnly:true,program:line.program,parentName:context.recipient.mode==="INDEPENDENT_MYTIME"?null:identity.parentName,learnerName:identity.learnerName}};
  }
  if(identity.parentName===null)return unavailable();
  try{
   const draft=validateDraft({id:null,parentName:identity.parentName,firstDue:body.firstDue,asOf,sameFamily:true,
    learners:[{id:"L1",name:identity.learnerName,program:"AC",pathId:line.pathId,position:line.position,
     earlyRenewal:identity.earlyRenewal,earlyRenewalDeadline:identity.earlyRenewalDeadline,start:line.start,end:line.end,weekdays:line.weekdays}]});
   if(typeof line.courseCount!=="number"||typeof line.installments!=="number"||line.benefit!=="standard")return invalid();
   const learner=draft.learners[0];
   if(!learner)return invalid();
   // Canonical family policy validates package/installment eligibility; no separate arithmetic.
   const selection={program:"AC",courseCount:line.courseCount,installments:line.installments,benefit:"standard"};
   familyQuote({learners:[{...learner,courseIds:pathFor(learner.pathId).map(c=>c.id),...selection}],firstDue:draft.firstDue,asOf:draft.asOf});
   return {policyVersion:version,payload:{...draft,_operatorSelection:[selection]} as Json};
  }catch{return invalid()}
 }
}
