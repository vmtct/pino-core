import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { ensureInitialCenter } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { PolicyResolver } from "../src/modules/policy-center/application/policy-resolver";
import { PolicyService } from "../src/modules/policy-center/application/policy-service";
import { DELIVERY_FUTURE_RESERVATION_POLICY } from "../src/modules/delivery/domain/admission-policy";
import { DELIVERY_MATERIALIZATION_POLICY } from "../src/modules/delivery/domain/materialization-policy";
import { MEMBERSHIP_RENEWAL_GRACE_POLICY } from "../src/modules/membership/domain/commercial";
import { OPEN_STUDIO_CANCELLATION_POLICY } from "../src/modules/open-studio/domain/open-studio";
import type { PolicyAuthorizer, PolicyTarget, PolicyVersionId } from "../src/modules/policy-center/domain/policy";
import { PolicyCenterAvailabilityGate, PolicyCenterTimekeepingGate } from "../src/modules/workforce/application/policy-center-adapters";
import { WORKFORCE_AVAILABILITY_POLICY, WORKFORCE_TIMEKEEPING_POLICY } from "../src/modules/workforce/domain/policy";
import { createCanonicalId, isCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const resolver = new PolicyResolver(db);
let centerId: CanonicalId<"center">;
let otherCenterId: CanonicalId<"center">;
let userId: CanonicalId<"access_user">;
let principal: AccessPrincipal;
let availabilityDraftId: PolicyVersionId;
let permissions = true;
const authorizer: PolicyAuthorizer = {
  authorizeSurface: () => permissions ? Promise.resolve() : Promise.reject(denied()),
  authorize: () => permissions ? Promise.resolve() : Promise.reject(denied()),
};

describe("Policy Center runtime — Workforce seed", () => {
  beforeAll(async () => {
    centerId = (await ensureInitialCenter(new D1CenterRepository(db))).id;
    otherCenterId = createCanonicalId<"center">();
    userId = createCanonicalId<"access_user">();
    const at = "2026-08-21T00:00:00.000Z";
    await db.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,'policy-other','Policy Other','UTC','active',?,?)`).bind(otherCenterId,at,at).run();
    await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId,at,at).run();
    principal = { userId, staffMemberId: null, externalProvider: "cloudflare_access", externalSubject: "policy-founder", email: "policy@example.com" };
  });

  it("creates UUIDv7 Center-scoped drafts, validates typed values, and protects mutation", async () => {
    const service = policyService();
    const created = await service.createDraft(context(),principal,WORKFORCE_AVAILABILITY_POLICY,{type:"CENTER",id:centerId},{value:{allowedActions:["EDIT","SUBMIT"]},changeReason:"Explicit local fixture"});
    availabilityDraftId = created.versionId;
    expect(isCanonicalId(created.streamId)).toBe(true);
    expect(isCanonicalId(created.versionId)).toBe(true);
    const row = await db.prepare(`SELECT target_type,target_id,payload_json FROM policy_streams s JOIN policy_versions v ON v.stream_id=s.id WHERE v.id=?`).bind(created.versionId).first<{target_type:string;target_id:string;payload_json:string}>();
    expect(row).toMatchObject({target_type:"CENTER",target_id:centerId});
    expect(row?.payload_json).toBe('{"allowedActions":["EDIT","SUBMIT"]}');
    await expect(service.createDraft(context(),principal,WORKFORCE_TIMEKEEPING_POLICY,{type:"CENTER",id:otherCenterId},{value:{allowedActions:["CHECK_IN"],extra:true},changeReason:"Malformed"})).rejects.toMatchObject({code:"POLICY_INVALID_PAYLOAD"});
    permissions=false;
    await expect(service.createDraft(context(),principal,WORKFORCE_TIMEKEEPING_POLICY,{type:"CENTER",id:otherCenterId},{value:{allowedActions:[]},changeReason:"Denied"})).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});
    permissions=true;
  });

  it("mutates only approved typed Delivery and Membership policy streams",async()=>{const service=policyService(),materialization=await service.createDraft(context(),principal,DELIVERY_MATERIALIZATION_POLICY,{type:"GLOBAL",id:null},{value:{horizonDays:30},changeReason:"typed delivery"});await service.publish(context(),principal,DELIVERY_MATERIALIZATION_POLICY,materialization.versionId,{effectiveFrom:"2026-09-01T00:00:00.000Z",expectedRevision:materialization.revision});expect((await resolver.resolve(DELIVERY_MATERIALIZATION_POLICY,{type:"GLOBAL",id:null},"2026-09-01T00:00:00.000Z")).value.horizonDays).toBe(30);await expect(service.createDraft(context(),principal,DELIVERY_FUTURE_RESERVATION_POLICY,{type:"CENTER",id:centerId},{value:{maxDaysAhead:1,extra:true},changeReason:"bad"})).rejects.toMatchObject({code:"POLICY_INVALID_PAYLOAD"});await expect(service.createDraft(context(),principal,MEMBERSHIP_RENEWAL_GRACE_POLICY,invalidPolicyTarget(),{value:{maxOccurrences:2,maxCalendarDays:7},changeReason:"bad target"})).rejects.toMatchObject({code:"POLICY_INVALID_INPUT"});await expect(service.createDraft(context(),principal,{domain:"delivery",key:"unknown.v1",validate:(value:unknown)=>value},{type:"GLOBAL",id:null},{value:{},changeReason:"unknown"})).rejects.toMatchObject({code:"POLICY_INVALID_INPUT"});const future=await service.createDraft(context(),principal,DELIVERY_FUTURE_RESERVATION_POLICY,{type:"CENTER",id:centerId},{value:{maxDaysAhead:0},changeReason:"typed future"}),grace=await service.createDraft(context(),principal,MEMBERSHIP_RENEWAL_GRACE_POLICY,{type:"GLOBAL",id:null},{value:{maxOccurrences:0,maxCalendarDays:0},changeReason:"typed grace"});expect(future.version).toBe(1);expect(grace.version).toBe(1);});

  it("resolves Open Studio cancellation CENTER first with GLOBAL fallback",async()=>{const service=policyService(),global=await service.createDraft(context(),principal,OPEN_STUDIO_CANCELLATION_POLICY,{type:"GLOBAL",id:null},{value:{passReleaseCutoffMinutesBeforeStart:15},changeReason:"global cancellation"}),center=await service.createDraft(context(),principal,OPEN_STUDIO_CANCELLATION_POLICY,{type:"CENTER",id:centerId},{value:{passReleaseCutoffMinutesBeforeStart:30},changeReason:"center cancellation"});await service.publish(context(),principal,OPEN_STUDIO_CANCELLATION_POLICY,global.versionId,{effectiveFrom:"2026-09-01T00:00:00.000Z",expectedRevision:global.revision});await service.publish(context(),principal,OPEN_STUDIO_CANCELLATION_POLICY,center.versionId,{effectiveFrom:"2026-09-01T00:00:00.000Z",expectedRevision:center.revision});expect((await resolver.resolveWithGlobalFallback(OPEN_STUDIO_CANCELLATION_POLICY,centerId,"2026-09-02T00:00:00.000Z")).value.passReleaseCutoffMinutesBeforeStart).toBe(30);expect((await resolver.resolveWithGlobalFallback(OPEN_STUDIO_CANCELLATION_POLICY,otherCenterId,"2026-09-02T00:00:00.000Z")).value.passReleaseCutoffMinutesBeforeStart).toBe(15);});

  it("publishes an append-only effective timeline with atomic audits and boundary resolution", async () => {
    const service=policyService();
    const first=await service.createDraft(context(),principal,WORKFORCE_TIMEKEEPING_POLICY,{type:"CENTER",id:centerId},{value:{allowedActions:["CHECK_IN"]},changeReason:"v1"});
    await service.publish(context(),principal,WORKFORCE_TIMEKEEPING_POLICY,first.versionId,{effectiveFrom:"2026-09-01T00:00:00.000Z",expectedRevision:first.revision});
    const second=await service.createDraft(context(),principal,WORKFORCE_TIMEKEEPING_POLICY,{type:"CENTER",id:centerId},{value:{allowedActions:["CHECK_IN","CHECK_OUT"]},changeReason:"v2",expectedRevision:2});
    await service.publish(context(),principal,WORKFORCE_TIMEKEEPING_POLICY,second.versionId,{effectiveFrom:"2026-10-01T00:00:00.000Z",expectedRevision:second.revision});
    expect((await resolver.resolve(WORKFORCE_TIMEKEEPING_POLICY,{type:"CENTER",id:centerId},"2026-09-30T23:59:59.999Z")).version).toBe(1);
    expect((await resolver.resolve(WORKFORCE_TIMEKEEPING_POLICY,{type:"CENTER",id:centerId},"2026-10-01T00:00:00.000Z")).version).toBe(2);
    const old=await db.prepare(`SELECT effective_until FROM policy_versions WHERE id=?`).bind(first.versionId).first<{effective_until:string}>();
    expect(old?.effective_until).toBe("2026-10-01T00:00:00.000Z");
    await expect(db.prepare(`UPDATE policy_versions SET payload_json='{"allowedActions":[]}' WHERE id=?`).bind(first.versionId).run()).rejects.toThrow(/POLICY_PUBLISHED_VERSION_IMMUTABLE/);
    await expect(db.prepare(`DELETE FROM policy_versions WHERE id=?`).bind(first.versionId).run()).rejects.toThrow(/POLICY_PUBLISHED_VERSION_IMMUTABLE/);
    expect((await db.prepare(`SELECT count(*) count FROM audit_events WHERE subject_id IN (?,?) AND action='POLICY_VERSION_PUBLISHED'`).bind(first.versionId,second.versionId).first<{count:number}>())?.count).toBe(2);
    expect((await db.prepare(`SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='POLICY_VERSION_SUPERSEDED'`).bind(first.versionId).first<{count:number}>())?.count).toBe(1);
    const stale=await service.createDraft(context(),principal,WORKFORCE_TIMEKEEPING_POLICY,{type:"CENTER",id:centerId},{value:{allowedActions:[]},changeReason:"stale publish",expectedRevision:4});
    await expect(service.publish(context(),principal,WORKFORCE_TIMEKEEPING_POLICY,stale.versionId,{effectiveFrom:"2026-12-01T00:00:00.000Z",expectedRevision:4})).rejects.toMatchObject({code:"POLICY_TIMELINE_CONFLICT"});
    expect((await db.prepare(`SELECT stored_state FROM policy_versions WHERE id=?`).bind(stale.versionId).first<{stored_state:string}>())?.stored_state).toBe("DRAFT");
    expect((await db.prepare(`SELECT count(*) count FROM audit_events WHERE subject_id=? AND action='POLICY_VERSION_PUBLISHED'`).bind(stale.versionId).first<{count:number}>())?.count).toBe(0);
  });

  it("fails closed for none, malformed, ambiguous, and non-chronological publication", async () => {
    await expect(resolver.resolve(WORKFORCE_AVAILABILITY_POLICY,{type:"CENTER",id:otherCenterId},"2026-09-01T00:00:00.000Z")).rejects.toMatchObject({code:"POLICY_RESOLUTION_UNAVAILABLE"});
    const service=policyService();
    const draft=await service.createDraft(context(),principal,WORKFORCE_AVAILABILITY_POLICY,{type:"CENTER",id:otherCenterId},{value:{allowedActions:["EDIT"]},changeReason:"ordered"});
    await service.publish(context(),principal,WORKFORCE_AVAILABILITY_POLICY,draft.versionId,{effectiveFrom:"2026-11-01T00:00:00.000Z",expectedRevision:draft.revision});
    const earlier=await service.createDraft(context(),principal,WORKFORCE_AVAILABILITY_POLICY,{type:"CENTER",id:otherCenterId},{value:{allowedActions:["SUBMIT"]},changeReason:"invalid order",expectedRevision:2});
    await expect(service.publish(context(),principal,WORKFORCE_AVAILABILITY_POLICY,earlier.versionId,{effectiveFrom:"2026-10-01T00:00:00.000Z",expectedRevision:earlier.revision})).rejects.toMatchObject({code:"POLICY_TIMELINE_CONFLICT"});
    const stream=await db.prepare(`SELECT stream_id FROM policy_versions WHERE id=?`).bind(draft.versionId).first<{stream_id:string}>();
    const badId=createCanonicalId<"policy_version">();
    await db.prepare(`INSERT INTO policy_versions(id,stream_id,version,stored_state,effective_from,effective_until,payload_json,created_by_user_id,created_at,change_reason,supersedes_version_id,publish_mutation_id) VALUES(?,?,99,'PUBLISHED','2026-11-15T00:00:00.000Z',NULL,'{"allowedActions":["EDIT"]}',?,'2026-08-21T00:00:00.000Z','ambiguity fixture',NULL,?)`).bind(badId,stream!.stream_id,userId,createCanonicalId<"policy_mutation">()).run();
    await expect(resolver.resolve(WORKFORCE_AVAILABILITY_POLICY,{type:"CENTER",id:otherCenterId},"2026-11-20T00:00:00.000Z")).rejects.toMatchObject({code:"POLICY_RESOLUTION_UNAVAILABLE"});
  });

  it("adapts all four Workforce actions with explicit fixtures and no default allow", async () => {
    await policyService().publish(context(),principal,WORKFORCE_AVAILABILITY_POLICY,availabilityDraftId,{effectiveFrom:"2026-09-01T00:00:00.000Z",expectedRevision:1});
    const availability=new PolicyCenterAvailabilityGate(resolver);
    expect(await availability.decide({action:"EDIT",centerId,staffMemberId:createCanonicalId<"staff_member">(),termWeekId:createCanonicalId<"term-week">(),now:"2026-09-10T00:00:00.000Z"})).toEqual({allowed:true});
    const timekeeping=new PolicyCenterTimekeepingGate(resolver);
    const base={userId,staffMemberId:createCanonicalId<"staff_member">(),centerId,now:"2026-09-10T00:00:00.000Z",workDate:"2026-09-10",currentSession:null,assignment:null,evidence:{ip:"203.0.113.1"}};
    expect(await timekeeping.decide({...base,action:"CHECK_IN"})).toEqual({allowed:true});
    expect(await timekeeping.decide({...base,action:"CHECK_OUT"})).toEqual({allowed:false,reason:"ACTION_NOT_ENABLED"});
    expect(await timekeeping.decide({...base,action:"CHECK_IN",centerId:createCanonicalId<"center">()})).toEqual({allowed:false,reason:"POLICY_UNAVAILABLE"});
    const schema=await db.prepare(`PRAGMA table_info(policy_versions)`).all<{name:string}>();
    expect(schema.results.map(x=>x.name)).not.toContain("evidence");
    expect((await db.prepare(`SELECT payload_json FROM audit_events WHERE action LIKE 'POLICY_VERSION_%'`).all<{payload_json:string}>()).results.every(x=>!x.payload_json.includes("203.0.113.1"))).toBe(true);
  });
});

function policyService(){return new PolicyService(db,authorizer,()=>new Date("2026-08-21T12:00:00.000Z"));}
function context(){return createRequestContext("development");}
function denied(){return Object.assign(new Error("denied"),{code:"ACCESS_PERMISSION_DENIED"});}
function invalidPolicyTarget():PolicyTarget{return{type:"PATH",id:createCanonicalId<"path_program">()} as unknown as PolicyTarget;}
