// PAP-2240 / Center-scoped Workshop Participation and per-instance Usage.
import type {RequestContext} from "../../../app/request-context";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,isCanonicalId,parseCanonicalId} from "../../../platform/ids/canonical-id";
import type {WorkshopStore} from "./mytime-workshop-service";
import {
  normalizeParticipationCreate,
  normalizeUsageInput,
  participationFingerprintInput,
  usageFingerprintInput,
  type GuardianConsentInput,
  type EventType,
  type ParticipationStatus,
  type UsageInput,
} from "../domain/mytime-workshop-participation";

export type ParticipationSurface = "BO" | "HO";
export type ParticipationCaller = {surface:ParticipationSurface;actorId:string;context:RequestContext};
export type ParticipationProjection = {
  id:string;
  eventId:string;
  centerId:string;
  personId:string;
  person:string;
  workshop:string;
  eventType:EventType;
  center:string;
  status:ParticipationStatus;
  version:number;
  group:string|null;
  usageCount:number;
  createdAt:string;
  createdBy:string;
  updatedAt:string;
  updatedBy:string;
};
export type UsageProjection = {
  id:string;
  participationId:string;
  eventId:string;
  centerId:string;
  personId:string;
  occurredAt:string;
  group:"ART"|"PIANO"|null;
  note:string|null;
  createdAt:string;
  createdBy:string;
};
export type ParticipationDetail = {participation:ParticipationProjection;usages:UsageProjection[]};
export type ParticipationReceipt = {
  fingerprint:string;
  participationId:string;
  usageId:string|null;
  committedVersion:number;
};
export type GuardianEligibility = {requiresConsent:boolean;guardianParentUserIds:string[]};
export type ParticipationRecord = {
  id:string;
  eventId:string;
  centerId:string;
  personId:string;
  status:ParticipationStatus;
  version:number;
  createdAt:string;
  createdBy:string;
  updatedAt:string;
  updatedBy:string;
};
export type CreateParticipationCommand = {
  actorId:string;
  keyHash:string;
  fingerprint:string;
  participation:ParticipationRecord;
  guardianConsent:GuardianConsentInput|null;
};
export type RecordUsageCommand = {
  actorId:string;
  keyHash:string;
  fingerprint:string;
  participationId:string;
  expectedVersion:number;
  usageId:string;
  centerId:string;
  personId:string;
  eventId:string;
  usage:UsageInput;
  recordedAt:string;
};

export interface ParticipationAuthority {
  authorizeHoRead(caller:ParticipationCaller):Promise<void>;
  authorizeBoRead(caller:ParticipationCaller,centerId:string):Promise<void>;
  authorizeBoManage(caller:ParticipationCaller,centerId:string):Promise<void>;
}
export interface ParticipationStore {
  get(id:string,centerId:string|null):Promise<ParticipationProjection|null>;
  detail(id:string,centerId:string|null):Promise<ParticipationDetail|null>;
  list(centerId:string|null,eventId:string|null,limit:number,beforeId:string|null):Promise<ParticipationProjection[]>;
  receipt(actorId:string,action:"CREATE_PARTICIPATION"|"RECORD_USAGE",keyHash:string):Promise<ParticipationReceipt|null>;
  guardianEligibility(personId:string,eventStartAt:string,centerId:string):Promise<GuardianEligibility>;
  commitCreate(context:RequestContext,command:CreateParticipationCommand):Promise<void>;
  commitUsage(context:RequestContext,command:RecordUsageCommand):Promise<void>;
}
export type ParticipationEventReader = Pick<WorkshopStore,"get">;

function invalid(field?:string):never {
  const base={code:ErrorCode.InvalidInput,message:"Invalid Participation request",category:"validation" as const,httpStatus:400};
  throw new DomainError(field?{...base,details:{field}}:base);
}
function denied():never {
  throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Participation action denied",category:"forbidden",httpStatus:403});
}
function absent():never {
  throw new DomainError({code:ErrorCode.NotFound,message:"Participation or Workshop not found",category:"not_found",httpStatus:404});
}
function conflict():never {
  throw new DomainError({code:ErrorCode.Conflict,message:"Participation version, duplicate or replay conflict",category:"conflict",httpStatus:409});
}
function canonical(value:string,field:string):string {
  if(!isCanonicalId(value)) invalid(field);
  return value;
}
function positiveVersion(value:number):number {
  if(!Number.isSafeInteger(value)||value<1||value>=Number.MAX_SAFE_INTEGER) invalid("expectedVersion");
  return value;
}
async function digest(value:string):Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value))),part=>part.toString(16).padStart(2,"0")).join("");
}
async function receiptKey(value:string):Promise<string> {
  if(typeof value!=="string"||!/^[A-Za-z0-9_-]{16,128}$/.test(value)) invalid("idempotencyKey");
  return digest(value);
}

export class MyTimeWorkshopParticipationService {
  constructor(
    private readonly store:ParticipationStore,
    private readonly events:ParticipationEventReader,
    private readonly authority:ParticipationAuthority,
    private readonly clock=()=>new Date(),
  ){}

  private async permitRead(caller:ParticipationCaller,centerId:string|null):Promise<void> {
    canonical(caller.actorId,"actorId");
    const actor=caller.context.actor;
    if(caller.surface==="HO"){
      if(centerId!==null||actor?.actorType!=="founder"||actor.subject!==caller.actorId) denied();
      await this.authority.authorizeHoRead(caller);
      return;
    }
    if(centerId===null||actor?.actorType!=="user"||actor.actorId!==caller.actorId||actor.support) denied();
    await this.authority.authorizeBoRead(caller,canonical(centerId,"centerId"));
  }
  private async permitManage(caller:ParticipationCaller,centerId:string):Promise<void> {
    canonical(caller.actorId,"actorId");
    const actor=caller.context.actor;
    if(caller.surface!=="BO"||actor?.actorType!=="user"||actor.actorId!==caller.actorId||actor.support) denied();
    await this.authority.authorizeBoManage(caller,canonical(centerId,"centerId"));
  }
  async list(caller:ParticipationCaller,centerId:string|null,opts:{eventId?:string;limit?:number;beforeId?:string}={}){
    if(centerId!==null) canonical(centerId,"centerId");
    const eventId=opts.eventId===undefined?null:canonical(opts.eventId,"eventId");
    const limit=opts.limit??50,beforeId=opts.beforeId===undefined?null:canonical(opts.beforeId,"beforeId");
    if(!Number.isSafeInteger(limit)||limit<1||limit>100) invalid("limit");
    await this.permitRead(caller,centerId);
    const rows=await this.store.list(centerId,eventId,limit+1,beforeId);
    await this.permitRead(caller,centerId);
    if(centerId!==null&&rows.some(row=>row.centerId!==centerId)) denied();
    return {participations:rows.slice(0,limit),nextBeforeId:rows.length>limit?rows[limit-1]!.id:null};
  }
  async detail(caller:ParticipationCaller,idValue:string,centerId:string|null):Promise<ParticipationDetail>{
    const id=canonical(idValue,"participationId");
    if(centerId!==null) canonical(centerId,"centerId");
    await this.permitRead(caller,centerId);
    const row=await this.store.detail(id,centerId);
    if(!row||(centerId!==null&&row.participation.centerId!==centerId)) absent();
    await this.permitRead(caller,centerId);
    return row;
  }
  private async prior(caller:ParticipationCaller,action:"CREATE_PARTICIPATION"|"RECORD_USAGE",keyHash:string,fingerprint:string,centerId:string){
    const receipt=await this.store.receipt(caller.actorId,action,keyHash);
    if(!receipt)return null;
    if(receipt.fingerprint!==fingerprint) conflict();
    const detail=await this.store.detail(receipt.participationId,centerId);
    if(!detail) absent();
    await this.permitManage(caller,centerId);
    return {detail,receipt,replayed:true as const};
  }
  async create(caller:ParticipationCaller,input:{eventId:string;centerId:string;idempotencyKey:string;body:unknown}){
    const eventId=canonical(input.eventId,"eventId"),centerId=canonical(input.centerId,"centerId");
    await this.permitManage(caller,centerId);
    const body=normalizeParticipationCreate(input.body);
    const keyHash=await receiptKey(input.idempotencyKey);
    const fingerprint=await digest(participationFingerprintInput(eventId,centerId,body));
    const old=await this.prior(caller,"CREATE_PARTICIPATION",keyHash,fingerprint,centerId);
    if(old)return {participation:old.detail.participation,usages:old.detail.usages,committedVersion:old.receipt.committedVersion,replayed:true};
    const event=await this.events.get(eventId,centerId);
    if(!event||event.centerId!==centerId) absent();
    if(event.status!=="SCHEDULED") conflict();
    const eligibility=await this.store.guardianEligibility(body.personId,event.startAt,centerId);
    if(eligibility.requiresConsent){
      if(!body.guardianConsent) invalid("guardianConsent");
      if(!eligibility.guardianParentUserIds.includes(body.guardianConsent.guardianParentUserId)) denied();
    }else if(body.guardianConsent) invalid("guardianConsent");
    const now=this.clock().toISOString();
    const participation:ParticipationRecord={
      id:createCanonicalId<"mytime_workshop_participation">(),
      eventId,centerId,personId:parseCanonicalId<"person">(body.personId),
      status:"INVITED",version:1,createdAt:now,createdBy:caller.actorId,updatedAt:now,updatedBy:caller.actorId,
    };
    try{
      await this.store.commitCreate(caller.context,{actorId:caller.actorId,keyHash,fingerprint,participation,guardianConsent:body.guardianConsent??null});
    }catch(error){
      const replay=await this.prior(caller,"CREATE_PARTICIPATION",keyHash,fingerprint,centerId);
      if(replay)return {participation:replay.detail.participation,usages:replay.detail.usages,committedVersion:replay.receipt.committedVersion,replayed:true};
      throw error;
    }
    const detail=await this.store.detail(participation.id,centerId);
    if(!detail) conflict();
    return {participation:detail.participation,usages:detail.usages,committedVersion:1,replayed:false};
  }
  async recordUsage(caller:ParticipationCaller,input:{participationId:string;centerId:string;idempotencyKey:string;body:unknown}){
    const participationId=canonical(input.participationId,"participationId"),centerId=canonical(input.centerId,"centerId");
    await this.permitManage(caller,centerId);
    const body=normalizeUsageInput(input.body);
    const keyHash=await receiptKey(input.idempotencyKey);
    const fingerprint=await digest(usageFingerprintInput(participationId,centerId,body));
    const old=await this.prior(caller,"RECORD_USAGE",keyHash,fingerprint,centerId);
    if(old)return {participation:old.detail.participation,usages:old.detail.usages,usageId:old.receipt.usageId,committedVersion:old.receipt.committedVersion,replayed:true};
    const current=await this.store.detail(participationId,centerId);
    if(!current) absent();
    if(current.participation.centerId!==centerId) absent();
    if(current.participation.version>=Number.MAX_SAFE_INTEGER-1) conflict();
    const event=await this.events.get(current.participation.eventId,centerId);
    if(!event||event.status!=="SCHEDULED") conflict();
    const recordedAt=this.clock().toISOString();
    const command:RecordUsageCommand={
      actorId:caller.actorId,keyHash,fingerprint,participationId,expectedVersion:positiveVersion(current.participation.version),
      usageId:createCanonicalId<"mytime_workshop_usage_instance">(),centerId,personId:current.participation.personId,
      eventId:current.participation.eventId,usage:body,recordedAt,
    };
    try{
      await this.store.commitUsage(caller.context,command);
    }catch(error){
      const replay=await this.prior(caller,"RECORD_USAGE",keyHash,fingerprint,centerId);
      if(replay)return {participation:replay.detail.participation,usages:replay.detail.usages,usageId:replay.receipt.usageId,committedVersion:replay.receipt.committedVersion,replayed:true};
      throw error;
    }
    const detail=await this.store.detail(participationId,centerId);
    if(!detail) conflict();
    return {participation:detail.participation,usages:detail.usages,usageId:command.usageId,committedVersion:command.expectedVersion+1,replayed:false};
  }
}