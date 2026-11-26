import {env} from "cloudflare:test";
import {beforeAll,expect,it} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createRequestContext,type RequestContext} from "../src/app/request-context";
import {submitHouseholdManualIntake,recoverHouseholdManualIntake,ManualIntakePrewriteRejection} from "../src/modules/acquisition/application/lead-household-manual-intake";
const db=env.DB,A=createCanonicalId<"center">(),B=createCanonicalId<"center">(),at="2026-11-26T00:00:00.000Z";
const ctx:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:createCanonicalId<"access_user">(),subject:"synthetic"}};
const other:RequestContext={...ctx,actor:{actorType:"user",actorId:createCanonicalId<"access_user">(),subject:"other"}};
const global={global:true,centerIds:[]},scope={global:false,centerIds:[A]},secret="synthetic-intake-receipt-key-not-deployed";
beforeAll(async()=>{for(const c of [A,B])await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(c,"intake-"+c.slice(-10),"Synthetic Center",at,at).run();});
const input=(centerId:string=A,phone="0900032402")=>({centerId,phone,sourceBrand:"PINO_HOUSE",intentKind:"GENERAL_INQUIRY",childAge:null});
it("PAP-2402 same actor/Center exact replay, no duplicate and committed-only recovery",async()=>{
 const key=crypto.randomUUID(),b=input();
 const first=await submitHouseholdManualIntake(db,ctx,scope,secret,key,b);
 expect(first).toMatchObject({centerId:A,status:"SUBMITTED"});
 expect(first.leadId).toBeTruthy();
 expect(await submitHouseholdManualIntake(db,ctx,scope,secret,key,{...b,phone:"+84 900032402"})).toEqual(first);
 expect(await recoverHouseholdManualIntake(db,ctx,scope,{centerId:A,key})).toEqual(first);
 await expect(submitHouseholdManualIntake(db,ctx,scope,secret,key,{...b,childAge:7})).rejects.toMatchObject({httpStatus:409});
 await expect(recoverHouseholdManualIntake(db,other,scope,{centerId:A,key})).rejects.toMatchObject({httpStatus:404});
 await expect(recoverHouseholdManualIntake(db,ctx,scope,{centerId:B,key})).rejects.toMatchObject({httpStatus:403});
 await expect(recoverHouseholdManualIntake(db,ctx,global,{centerId:B,key})).rejects.toMatchObject({httpStatus:404});
 expect(await db.prepare("SELECT count(*) n FROM acquisition_intents WHERE lead_id=?").bind(first.leadId).first("n")).toBe(1);
});
it("PAP-2402 preserves canonical cross-Center intake but hides aggregate identity",async()=>{
 const original=await submitHouseholdManualIntake(db,ctx,global,secret,crypto.randomUUID(),input(B,"0900032403"));
 const key=crypto.randomUUID(),b=input(A,"0900032403");
 const mixed=await submitHouseholdManualIntake(db,ctx,scope,secret,key,b);
 expect(mixed.leadId).toBeNull();expect(mixed.intentId).not.toBe(original.intentId);
 expect(await recoverHouseholdManualIntake(db,ctx,scope,{centerId:A,key})).toEqual(mixed);
 expect((await recoverHouseholdManualIntake(db,ctx,global,{centerId:A,key})).leadId).toBe(original.leadId);
 expect(await db.prepare("SELECT count(*) n FROM acquisition_intents WHERE lead_id=?").bind(original.leadId).first("n")).toBe(2);
});
it("PAP-2402 denies invalid data, ungranted/inactive Center and non-user",async()=>{
 const key=crypto.randomUUID(),b=input();
 await expect(submitHouseholdManualIntake(db,ctx,scope,secret,key,input(B))).rejects.toMatchObject({httpStatus:403});
 await expect(submitHouseholdManualIntake(db,ctx,scope,secret,key,{...b,phone:"bad"})).rejects.toMatchObject({httpStatus:400});
 await expect(submitHouseholdManualIntake(db,ctx,scope,secret,key,{...b,extra:"private"})).rejects.toMatchObject({httpStatus:400});
 await expect(recoverHouseholdManualIntake(db,createRequestContext("development"),global,{centerId:A,key})).rejects.toMatchObject({httpStatus:403});
 await expect(recoverHouseholdManualIntake(db,ctx,global,{centerId:createCanonicalId<"center">(),key})).rejects.toMatchObject({httpStatus:403});
});
it("PAP-2402 postcommit projection failure cannot become prewrite rejection",async()=>{
 const key=crypto.randomUUID(),b=input(A,"0900032404");
 let committed=false;
 const wrapped={
  prepare(sql:string){if(committed&&sql.startsWith("SELECT r.result_json,i.id intentId"))return {bind:()=>({first:()=>Promise.resolve(null)})};return db.prepare(sql);},
  async batch(statements:D1PreparedStatement[]){const result=await db.batch(statements);committed=true;return result;}
 } as unknown as D1Database;
 await expect(submitHouseholdManualIntake(wrapped,ctx,scope,secret,key,b)).rejects.toMatchObject({httpStatus:404});
 const receipt=await recoverHouseholdManualIntake(db,ctx,scope,{centerId:A,key});
 expect(receipt.leadId).toBeTruthy();
 expect(await db.prepare("SELECT count(*) n FROM acquisition_intents WHERE lead_id=?").bind(receipt.leadId).first("n")).toBe(1);
 await expect(submitHouseholdManualIntake(db,ctx,scope,secret,crypto.randomUUID(),{...b,phone:"bad"})).rejects.toBeInstanceOf(ManualIntakePrewriteRejection);
});
