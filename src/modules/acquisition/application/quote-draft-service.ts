import type { AccessPrincipal } from "../../access-control/domain/types";
import type { QuoteLeaderAdmission, QuoteLeaderScope } from "../../workforce/application/quote-leader-admission";
import type { QuoteRecipientAdmission, quoteRecipientWriteFence } from "../../identity/application/quote-recipient-admission";
import { createCanonicalId, isCanonicalId } from "../../../platform/ids/canonical-id";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";

type Recipient = Parameters<typeof quoteRecipientWriteFence>[0];
type Scope = QuoteLeaderScope;
type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type CanonicalQuoteDraft = Readonly<{ policyVersion: string; payload: Json }>;
export type QuoteDraftProjection = Readonly<{
  id: string; status: "draft"; revision: number; createdAt: string; updatedAt: string;
}>;
export type QuoteDraftDetail = QuoteDraftProjection & Readonly<{ recipient: Recipient; draft: CanonicalQuoteDraft }>;
export type QuoteDraftResult = Readonly<{ outcome: "created" | "recovered" | "updated"; row: QuoteDraftProjection }>;
export interface QuoteDraftPolicy {
  /** Trusted server adapter. Resolve identity labels and eligibility; never accept client totals or discounts. */
  validate(input: unknown, context: Readonly<{ recipient: Recipient; centerId: string; at: Date }>): Promise<CanonicalQuoteDraft>;
}
export type QuoteDraftWrite = Readonly<{
  scope: Scope; recipient: Recipient; draft: CanonicalQuoteDraft; at: Date;
}>;
export type QuoteDraftCreate = QuoteDraftWrite & Readonly<{ id: string; intentId: string; fingerprint: string }>;
export type QuoteDraftUpdate = QuoteDraftWrite & Readonly<{ id: string; expectedRevision: number }>;
/** An implementation must revalidate authoritative ACL/active duty and recipient in the SAME
 * statement as each operation, with CAS, intent uniqueness and immutable attributable audit.
 * A preflight scope is not a permission token. No runtime adapter is registered by this module. */
export interface QuoteDraftRepository {
  list(scope: Scope, limit: number): Promise<readonly QuoteDraftProjection[]>;
  read(scope: Scope, id: string): Promise<QuoteDraftDetail | null>;
  create(command: QuoteDraftCreate): Promise<QuoteDraftResult | null>;
  recover(command: QuoteDraftCreate): Promise<QuoteDraftProjection | null>;
  update(command: QuoteDraftUpdate): Promise<QuoteDraftProjection | null>;
}
const invalid=():never=>{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid quote draft request",category:"validation",httpStatus:400});};
const unavailable=():never=>{throw new DomainError({code:ErrorCode.Conflict,message:"Quote draft unavailable or changed",category:"conflict",httpStatus:409});};
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const exact=(v:unknown,keys:string[]):Record<string,unknown>=>{
  if(!object(v)||Object.keys(v).length!==keys.length||!keys.every(k=>Object.hasOwn(v,k)))return invalid();
  return v;
};
const id=(v:unknown):string=>typeof v==="string"&&isCanonicalId(v)?v:invalid();
const intent=(v:unknown):string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v)?v:invalid();
const revision=(v:unknown):number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=1?v:invalid();
function canonical(value:Json):string {
  if(value===null||typeof value==="boolean"||typeof value==="string")return JSON.stringify(value);
  if(typeof value==="number"&&Number.isFinite(value))return JSON.stringify(value);
  if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
  if(object(value)&&Object.getPrototypeOf(value)===Object.prototype)
    return "{"+Object.keys(value).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k] as Json)).join(",")+"}";
  return invalid();
}
async function fingerprint(draft:CanonicalQuoteDraft,recipient:Recipient):Promise<string>{
  // IAP asOf is a server-derived evaluation date, not part of the operator's intent.
  const payload:Json=object(draft.payload)?Object.fromEntries(Object.entries(draft.payload).filter(([key])=>key!=="asOf")):draft.payload;
  const bytes=new TextEncoder().encode(canonical({policyVersion:draft.policyVersion,payload,recipient:{...recipient}}));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
}
/** Approved M2A application orchestration; not route registration or deployed ACL. */
export class QuoteDraftService {
  constructor(private readonly leader:Pick<QuoteLeaderAdmission,"require">,
    private readonly recipients:Pick<QuoteRecipientAdmission,"resolve">,
    private readonly policy:QuoteDraftPolicy,private readonly repository:QuoteDraftRepository,
    private readonly clock:()=>Date=()=>new Date()) {}
  async list(principal:AccessPrincipal,centerId:string,limit=50){
    if(!Number.isSafeInteger(limit)||limit<1||limit>100)return invalid();
    const scope=await this.leader.require(principal,"list",id(centerId));
    return this.repository.list(scope,limit);
  }
  async read(principal:AccessPrincipal,centerId:string,quoteId:unknown){
    const key=id(quoteId),scope=await this.leader.require(principal,"read",id(centerId));
    return await this.repository.read(scope,key)??unavailable();
  }
  private async prepare(principal:AccessPrincipal,centerId:string,action:"create"|"update",input:Record<string,unknown>):Promise<QuoteDraftWrite>{
    const scope=await this.leader.require(principal,action,id(centerId));
    const recipient=await this.recipients.resolve(principal,scope.centerId,input.recipient,action);
    const at=this.clock();
    const draft=await this.policy.validate(input.draft,{recipient,centerId:scope.centerId,at});
    if(typeof draft.policyVersion!=="string"||draft.policyVersion.length===0||draft.policyVersion.length>200)return invalid();
    // Validate the policy adapter's canonical output for deterministic intent recovery.
    canonical(draft.payload);
    return {scope,recipient,draft,at};
  }
  async create(principal:AccessPrincipal,centerId:string,input:unknown):Promise<QuoteDraftResult>{
    const body=exact(input,["intentId","recipient","draft"]),intentId=intent(body.intentId);
    const command=await this.prepare(principal,centerId,"create",body);
    const data={...command,id:createCanonicalId(),intentId,fingerprint:await fingerprint(command.draft,command.recipient)};
    return await this.repository.create(data)??unavailable();
  }
  async recover(principal:AccessPrincipal,centerId:string,input:unknown):Promise<QuoteDraftResult>{
    const body=exact(input,["intentId","recipient","draft"]),intentId=intent(body.intentId);
    // Explicit recovery requires the same current create permission; repository must not insert.
    const command=await this.prepare(principal,centerId,"create",body);
    const row=await this.repository.recover({...command,id:createCanonicalId(),intentId,fingerprint:await fingerprint(command.draft,command.recipient)});
    return row?{outcome:"recovered",row}:unavailable();
  }
  async update(principal:AccessPrincipal,centerId:string,quoteId:unknown,input:unknown):Promise<QuoteDraftResult>{
    const key=id(quoteId),body=exact(input,["expectedRevision","recipient","draft"]),expectedRevision=revision(body.expectedRevision);
    const command=await this.prepare(principal,centerId,"update",body);
    const row=await this.repository.update({...command,id:key,expectedRevision});
    return row?{outcome:"updated",row}:unavailable();
  }
}
