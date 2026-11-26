import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import {recoverLeadReceipt} from "../src/modules/acquisition/application/lead-household-recovery";
import {LeadHouseholdCommandService,leadReceiptKeyHash} from "../src/modules/acquisition/application/lead-household-command-service";
import {AcquisitionLeadService} from "../src/modules/acquisition/application/acquisition-lead-service";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createRequestContext,type RequestContext} from "../src/app/request-context";
const db=env.DB,actor=createCanonicalId<"access_user">(),A=createCanonicalId<"center">(),B=createCanonicalId<"center">();
const context:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:actor,subject:"synthetic"}};
const other:RequestContext={...context,actor:{actorType:"user",actorId:createCanonicalId<"access_user">(),subject:"synthetic other"}};
const global={global:true,centerIds:[]},scope={global:false,centerIds:[A]};
const service=new LeadHouseholdCommandService(db,"synthetic-recovery-test-key-not-for-deployment");
const at="2026-11-26T00:00:00.000Z";let n=0;
const key=()=>crypto.randomUUID();
async function intent(id:string,center:string|null){
 await db.prepare("INSERT INTO acquisition_intents(id,lead_id,source_brand,source_surface,intent_kind,provenance_json,status,created_at,updated_at,version) VALUES(?,?,'PINO_HOUSE','STAFF','GENERAL_INQUIRY',?,'SUBMITTED',?,?,1)").bind(createCanonicalId(),id,JSON.stringify(center?{centerId:center}:{}),at,at).run();
}
async function seed(center?:string){
 const id=createCanonicalId<"acquisition_lead">(),phone="090008"+String(++n).padStart(4,"0");
 await db.prepare("INSERT INTO acquisition_leads(id,contact_type,normalized_contact_value,status,created_at,updated_at,version) VALUES(?,'PHONE',?,'ACTIVE',?,?,1)").bind(id,phone,at,at).run();
 if(center)await intent(id,center);
 return {id,phone};
}
describe("PAP-2398 committed-only actor-scoped recovery",()=>{
 it("recovers exact contact receipt even after later edits, without mutation or PII",async()=>{
  const {id,phone}=await seed(A),k=key();
  const receipt=await service.updateContact(context,scope,id,{expectedVersion:1,idempotencyKey:k,contact:{phone,contactDisplayName:"Synthetic name"}});
  await service.updateContact(context,scope,id,{expectedVersion:2,idempotencyKey:key(),contact:{phone,contactDisplayName:"Later name"}});
  const input={kind:"contact",key:k,target:id,expectedVersion:1};
  expect(await recoverLeadReceipt(db,context,scope,input)).toEqual(receipt);
  expect(await db.prepare("SELECT version FROM acquisition_leads WHERE id=?").bind(id).first("version")).toBe(3);
  expect(await db.prepare("SELECT count(*) n FROM acquisition_lead_command_receipts WHERE lead_id=?").bind(id).first("n")).toBe(2);
  for(const bad of [{...input,expectedVersion:2},{...input,key:key()},{...input,kind:"addMember"},{...input,target:createCanonicalId()}])await expect(recoverLeadReceipt(db,context,scope,bad)).rejects.toMatchObject({httpStatus:404});
  await expect(recoverLeadReceipt(db,other,scope,input)).rejects.toMatchObject({httpStatus:404});
  await expect(recoverLeadReceipt(db,context,{global:false,centerIds:[B]},input)).rejects.toMatchObject({httpStatus:404});
  await intent(id,null);
  await expect(recoverLeadReceipt(db,context,scope,input)).rejects.toMatchObject({httpStatus:404});
  expect(await recoverLeadReceipt(db,context,global,input)).toEqual(receipt);
 });
 it("recovers create and reuse only from actor-bound receipt, never phone or absence",async()=>{
  const k=key(),phone="090008"+String(++n).padStart(4,"0");
  const created=await service.createOrReuse(context,global,{idempotencyKey:k,contact:{phone,contactDisplayName:null}});
  const input={kind:"create",key:k,target:null,expectedVersion:null};
  expect(await recoverLeadReceipt(db,context,global,input)).toEqual(created);
  await expect(recoverLeadReceipt(db,other,global,input)).rejects.toMatchObject({httpStatus:404});
  await expect(recoverLeadReceipt(db,context,scope,input)).rejects.toMatchObject({httpStatus:404});
  const reusedKey=key();
  const reused=await service.createOrReuse(context,global,{idempotencyKey:reusedKey,contact:{phone,contactDisplayName:null}});
  expect(reused.created).toBe(false);
  expect(await recoverLeadReceipt(db,context,global,{...input,key:reusedKey})).toEqual(reused);
 });
 it("recovers archive using the exact actor and operation-bound existing hash",async()=>{
  const {id}=await seed(),k=key(),hash=await leadReceiptKeyHash(context.environment,actor,"ARCHIVE:"+id,k);
  await new AcquisitionLeadService(db).archiveLead(context,id,{idempotencyKeyHash:hash,requestFingerprint:"a".repeat(64),expectedVersion:1,reason:"Synthetic close"});
  const input={kind:"archive",key:k,target:id,expectedVersion:1};
  expect(await recoverLeadReceipt(db,context,global,input)).toEqual({leadId:id,version:2});
  await expect(recoverLeadReceipt(db,other,global,input)).rejects.toMatchObject({httpStatus:404});
  await expect(recoverLeadReceipt(db,context,scope,input)).rejects.toMatchObject({httpStatus:404});
 });
 it("rejects invalid input and non-user context before lookup",async()=>{
  const input={kind:"create",key:key(),target:null,expectedVersion:null};
  for(const bad of [{...input,kind:"constructor"},{...input,key:"short"},{...input,target:A},{...input,phone:"synthetic"},{...input,expectedVersion:1}])await expect(recoverLeadReceipt(db,context,global,bad)).rejects.toMatchObject({httpStatus:400});
  await expect(recoverLeadReceipt(db,createRequestContext("development"),global,input)).rejects.toMatchObject({httpStatus:403});
 });
});
