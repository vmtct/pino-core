import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import {transitionHouseholdIntent,recoverHouseholdIntent} from "../src/modules/acquisition/application/lead-household-intent-service";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createRequestContext,type RequestContext} from "../src/app/request-context";
const db=env.DB,actor=createCanonicalId<"access_user">(),A=createCanonicalId<"center">(),B=createCanonicalId<"center">();
const context:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:actor,subject:"synthetic"}};
const other:RequestContext={...context,actor:{actorType:"user",actorId:createCanonicalId<"access_user">(),subject:"other"}};
const global={global:true,centerIds:[]},scope={global:false,centerIds:[A]};
const secret="synthetic-household-intent-key-not-deployed",at="2026-11-26T00:00:00.000Z";let n=0;
async function addIntent(leadId:string,center:string|null){
 const id=createCanonicalId<"acquisition_intent">();
 await db.prepare("INSERT INTO acquisition_intents(id,lead_id,source_brand,source_surface,intent_kind,provenance_json,status,created_at,updated_at,version) VALUES(?,?,'PINO_HOUSE','STAFF','GENERAL_INQUIRY',?,'SUBMITTED',?,?,1)").bind(id,leadId,JSON.stringify(center?{centerId:center}:{}),at,at).run();
 return id;
}
async function seed(center:string|null=A){
 const leadId=createCanonicalId<"acquisition_lead">();
 await db.prepare("INSERT INTO acquisition_leads(id,contact_type,normalized_contact_value,status,created_at,updated_at,version) VALUES(?,'PHONE',?,'ACTIVE',?,?,1)").bind(leadId,"090009"+String(++n).padStart(4,"0"),at,at).run();
 return {leadId,intentId:await addIntent(leadId,center)};
}
const input=(expectedVersion=1,idempotencyKey=crypto.randomUUID())=>({expectedVersion,idempotencyKey});
describe("PAP-2399 atomic scoped Intent lifecycle",()=>{
 it("preserves F1 statuses, CAS, replay, verification and close reason",async()=>{
  const {leadId,intentId}=await seed(),first=input();
  const run=(action:Parameters<typeof transitionHouseholdIntent>[6],body:Parameters<typeof transitionHouseholdIntent>[7])=>transitionHouseholdIntent(db,context,scope,secret,leadId,intentId,action,body);
  const receipt=await run("contacted",first);
  expect(receipt).toEqual({leadId,intentId,status:"CONTACTED",version:2});
  expect(await run("contacted",first)).toEqual(receipt);
  await expect(run("contacted",{...first,expectedVersion:2})).rejects.toMatchObject({httpStatus:409});
  await expect(run("verify-contact",input(1))).rejects.toMatchObject({httpStatus:409});
  expect((await run("verify-contact",input(2))).status).toBe("CONTACT_VERIFIED");
  expect((await run("close",{...input(3),reason:"  Synthetic close  "})).status).toBe("CLOSED");
  const row=await db.prepare("SELECT status,version,verification_method,close_reason,contacted_at,verified_at,closed_at FROM acquisition_intents WHERE id=?").bind(intentId).first();
  expect(row).toMatchObject({status:"CLOSED",version:4,verification_method:"ZALO_MANUAL",close_reason:"Synthetic close"});
  expect(row?.contacted_at&&row.verified_at&&row.closed_at).toBeTruthy();
  expect(await db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=?").bind(intentId).first("n")).toBe(3);
  expect(await db.prepare("SELECT version FROM acquisition_leads WHERE id=?").bind(leadId).first("version")).toBe(1);
 });
 it("does not expose replay or mutate wrong parent, wrong Center, mixed or unassigned",async()=>{
  const a=await seed(),b=await seed(B),unassigned=await seed(null),first=input();
  const call=(leadId:string,intentId:string,body=first,s=scope,ctx=context)=>transitionHouseholdIntent(db,ctx,s,secret,leadId,intentId,"contacted",body);
  await expect(call(a.leadId,b.intentId)).rejects.toMatchObject({httpStatus:404});
  await expect(call(b.leadId,b.intentId)).rejects.toMatchObject({httpStatus:404});
  await expect(call(unassigned.leadId,unassigned.intentId)).rejects.toMatchObject({httpStatus:404});
  const receipt=await call(a.leadId,a.intentId);
  await expect(call(a.leadId,a.intentId,first,scope,other)).rejects.toMatchObject({httpStatus:409});
  await addIntent(a.leadId,B);
  await expect(call(a.leadId,a.intentId)).rejects.toMatchObject({httpStatus:404});
  expect(await call(a.leadId,a.intentId,first,global)).toEqual(receipt);
  expect(await db.prepare("SELECT version FROM acquisition_intents WHERE id=?").bind(b.intentId).first("version")).toBe(1);
 });
 it("one CAS winner, same-key replay, rollback on audit failure",async()=>{
  const a=await seed(),run=(body:ReturnType<typeof input>)=>transitionHouseholdIntent(db,context,scope,secret,a.leadId,a.intentId,"contacted",body);
  const results=await Promise.allSettled([run(input()),run(input())]);
  expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
  const b=await seed(),same=input();
  const both=await Promise.all([transitionHouseholdIntent(db,context,scope,secret,b.leadId,b.intentId,"contacted",same),transitionHouseholdIntent(db,context,scope,secret,b.leadId,b.intentId,"contacted",same)]);
  expect(both[0]).toEqual(both[1]);
  const c=await seed();
  await db.prepare("CREATE TRIGGER pap2399_audit_failure BEFORE INSERT ON audit_events WHEN NEW.subject_id='"+c.intentId+"' BEGIN SELECT RAISE(ABORT,'synthetic'); END").run();
  try{await expect(transitionHouseholdIntent(db,context,scope,secret,c.leadId,c.intentId,"contacted",input())).rejects.toThrow();}finally{await db.prepare("DROP TRIGGER pap2399_audit_failure").run();}
  expect(await db.prepare("SELECT version FROM acquisition_intents WHERE id=?").bind(c.intentId).first("version")).toBe(1);
  expect(await db.prepare("SELECT count(*) n FROM command_receipts WHERE subject_id=?").bind(c.intentId).first("n")).toBe(0);
 });
 it("rejects invalid reason, support/non-user and overlong version",async()=>{
  const a=await seed();
  await expect(transitionHouseholdIntent(db,context,scope,secret,a.leadId,a.intentId,"close",{...input(),reason:" "})).rejects.toMatchObject({httpStatus:400});
  await expect(transitionHouseholdIntent(db,context,scope,secret,a.leadId,a.intentId,"contacted",input(Number.MAX_SAFE_INTEGER))).rejects.toMatchObject({httpStatus:400});
  await expect(transitionHouseholdIntent(db,createRequestContext("development"),global,secret,a.leadId,a.intentId,"contacted",input())).rejects.toMatchObject({httpStatus:403});
 });
});
it("PAP-2399 committed recovery binds actor, parent, child, action, CAS and live scope",async()=>{
 const a=await seed(),b=await seed(B),first=input();
 const receipt=await transitionHouseholdIntent(db,context,scope,secret,a.leadId,a.intentId,"contacted",first);
 const request={action:"contacted",key:first.idempotencyKey,expectedVersion:1};
 const recover=(body:unknown=request,ctx=context,s=scope,leadId:string=a.leadId,intentId:string=a.intentId)=>recoverHouseholdIntent(db,ctx,s,leadId,intentId,body);
 expect(await recover()).toEqual({...receipt,currentVersion:2,currentStatus:"CONTACTED"});
 await transitionHouseholdIntent(db,context,scope,secret,a.leadId,a.intentId,"verify-contact",input(2));
 expect(await recover()).toEqual({...receipt,currentVersion:3,currentStatus:"CONTACT_VERIFIED"});
 for(const wrong of [{...request,key:crypto.randomUUID()},{...request,action:"close"},{...request,expectedVersion:2}])await expect(recover(wrong)).rejects.toMatchObject({httpStatus:404});
 await expect(recover({...request,reason:"private"})).rejects.toMatchObject({httpStatus:400});
 await expect(recover(request,other)).rejects.toMatchObject({httpStatus:404});
 await expect(recover(request,context,scope,b.leadId,a.intentId)).rejects.toMatchObject({httpStatus:404});
 await expect(recover(request,context,scope,a.leadId,b.intentId)).rejects.toMatchObject({httpStatus:404});
 await addIntent(a.leadId,B);
 await expect(recover()).rejects.toMatchObject({httpStatus:404});
 expect(await recover(request,context,global)).toEqual({...receipt,currentVersion:3,currentStatus:"CONTACT_VERIFIED"});
 expect(await db.prepare("SELECT count(*) n FROM command_receipts WHERE subject_id=?").bind(a.intentId).first("n")).toBe(2);
 expect(await db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=?").bind(a.intentId).first("n")).toBe(2);
});
it("PAP-2399 never reports stale rejection after its own atomic commit",async()=>{
 const a=await seed(),first=input();let committed=false;
 const wrapped={
  prepare(sql:string){
   if(committed&&sql.startsWith("SELECT r.request_fingerprint,r.result_json"))return {bind:()=>({first:()=>Promise.resolve(null)})};
   return db.prepare(sql);
  },
  async batch(statements:D1PreparedStatement[]){const result=await db.batch(statements);committed=true;return result;}
 } as unknown as D1Database;
 await expect(transitionHouseholdIntent(wrapped,context,scope,secret,a.leadId,a.intentId,"contacted",first)).rejects.toMatchObject({httpStatus:503});
 expect(await recoverHouseholdIntent(db,context,scope,a.leadId,a.intentId,{action:"contacted",key:first.idempotencyKey,expectedVersion:1})).toMatchObject({version:2,currentVersion:2});
 const stale=input(1);
 await expect(transitionHouseholdIntent(db,context,scope,secret,a.leadId,a.intentId,"verify-contact",stale)).rejects.toMatchObject({httpStatus:409,code:"ACQUISITION_STALE_VERSION"});
 expect(await db.prepare("SELECT count(*) n FROM command_receipts WHERE subject_id=?").bind(a.intentId).first("n")).toBe(1);
});
