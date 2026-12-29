import type { CanonicalQuoteDraft, QuoteDraftPolicy } from "../../modules/acquisition/application/quote-draft-service";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { validateDraft, pathFor } from "./canon/quote-manager.mjs";
import { familyQuote, FAMILY_VERSION } from "./canon/family-policy.mjs";
import { todayICT } from "./canon/payment-policy.js";
import manifest from "./manifest.json";

type Context = Parameters<QuoteDraftPolicy["validate"]>[1];
type Json = CanonicalQuoteDraft["payload"];
type BoundLearner=Readonly<{learnerName:string;earlyRenewal:boolean;earlyRenewalDeadline:string;academic?:{program:string;pathId:string;position:number}}>;
type BoundRecipient=(Readonly<{parentName:string|null}>&BoundLearner)|Readonly<{parentName:string;learners:readonly BoundLearner[]}>;
/** Identity-owned provider resolves current labels and renewal eligibility. Trusted academic
 * mapping is required for an existing learner's priced AC draft; never infer it from client choice.
 * The production Core academic-to-IAP mapping is not yet qualified. No serving registration. */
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
const lineKeys=["program","pathId","position","start","end","weekdays","courseCount","installments","benefit"] as const;
const isExisting=(context:Context,i:number)=>"learners" in context.recipient?
 context.recipient.learners[i]?.kind==="EXISTING":context.recipient.mode==="EXISTING_PARENT_EXISTING_LEARNER";
const unpriced=(line:Record<string,unknown>)=>line.pathId===null&&line.position===null&&line.start===""&&line.end===""&&Array.isArray(line.weekdays)&&line.weekdays.length===0&&line.courseCount===null&&line.installments===null&&line.benefit===null;
/** Immutable IAP source adapter. Validates 1-3 ordered family members, using only trusted
 * labels. Nonqualified releases are consultation-only (entire family); no monetary response,
 * pricing activation, delivery, enrollment, or public link. */
export class IapQuoteDraftPolicy implements QuoteDraftPolicy {
 constructor(private readonly identities:IapQuoteIdentityBinding){}
 async validate(input:unknown,context:Context):Promise<CanonicalQuoteDraft>{
  const body=exact(input,["firstDue","lines"]);
  const count="learners" in context.recipient?context.recipient.learners.length:1;
  if(!Array.isArray(body.lines)||count<1||count>3||body.lines.length!==count)return invalid();
  const lines=body.lines.map((raw:unknown)=>exact(raw,lineKeys));
  if(lines.some(line=>typeof line.program!=="string"||!allowedPrograms.some(p=>p===line.program)))return invalid();
  const identity=await this.identities.resolve(context);
  if(!identity)return unavailable();
  const labels="learners" in identity?identity.learners:[identity];
  if(labels.length!==count)return unavailable();
  const asOf=todayICT(context.at);
  const independent=context.recipient.mode==="INDEPENDENT_MYTIME";
  if(independent&&(count!==1||lines[0]?.program!=="MYTIME"))return invalid();
  if(!independent&&identity.parentName===null)return unavailable();
  const consultation=lines.some(line=>line.program!=="AC");
  if(consultation&&body.firstDue!==null)return invalid();
  const selections:Record<string,unknown>[]=[];
  const ac:{raw:Record<string,unknown>;selection:{program:string;courseCount:number;installments:number;benefit:string}}[]=[];
  for(const [i,line] of lines.entries()){
   const label=labels[i];
   if(!label)return unavailable();
   if(line.program!=="AC"){
    if(!unpriced(line))return invalid();
    selections.push({name:label.learnerName,program:line.program,consultationOnly:true});
    continue;
   }
   if(isExisting(context,i)){
    if(!label.academic)return unavailable();
    if(label.academic.program!==line.program||label.academic.pathId!==line.pathId||label.academic.position!==line.position)return invalid();
   }
   if(typeof line.courseCount!=="number"||typeof line.installments!=="number"||line.benefit!=="standard")return invalid();
   const selection={program:"AC",courseCount:line.courseCount,installments:line.installments,benefit:"standard"};
   const raw={id:"L"+String(i+1),name:label.learnerName,program:"AC",pathId:line.pathId,position:line.position,
      earlyRenewal:label.earlyRenewal,earlyRenewalDeadline:label.earlyRenewalDeadline,start:line.start,end:line.end,weekdays:line.weekdays};
   ac.push({raw,selection});
   selections.push({name:label.learnerName,program:"AC",pathId:line.pathId,position:line.position,courseCount:line.courseCount,installments:line.installments,benefit:line.benefit});
  }
  try{
   if(consultation){
    // Mixed-qualification families have no payable schedule. Validate any AC choices only;
    // never calculate or persist a partial price or invent a due date for this consultation.
    if(ac.length){
     const check=validateDraft({id:null,parentName:identity.parentName,firstDue:asOf,asOf,sameFamily:true,learners:ac.map(x=>x.raw)});
     for(const [i,l] of check.learners.entries())familyQuote({learners:[{...l,courseIds:pathFor(l.pathId).map(c=>c.id),...ac[i]?.selection}],asOf,firstDue:asOf});
    }
    if(count===1)return {policyVersion:version,payload:{consultationOnly:true,program:lines[0]?.program as string,parentName:independent?null:identity.parentName,learnerName:labels[0]?.learnerName??""}};
    return {policyVersion:version,payload:{consultationOnly:true,parentName:identity.parentName,learners:selections} as Json};
   }
   const draft=validateDraft({id:null,parentName:identity.parentName,firstDue:body.firstDue,asOf,sameFamily:true,learners:ac.map(x=>x.raw)});
   familyQuote({learners:draft.learners.map((l,i)=>({...l,courseIds:pathFor(l.pathId).map(c=>c.id),...ac[i]?.selection})),firstDue:draft.firstDue,asOf:draft.asOf});
   return {policyVersion:version,payload:{...draft,_operatorSelection:ac.map(x=>x.selection)} as Json};
  }catch{return invalid()}
 }
}
