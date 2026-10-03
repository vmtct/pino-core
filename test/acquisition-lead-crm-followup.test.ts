import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal } from "../src/transport/bo/bo-transport";

const db = env.DB;
let founder: AccessPrincipal;

beforeAll(async () => {
  const bootstrap = await ensureFounderBootstrap(db, createRequestContext("development"), "crm-founder@pino.invalid");
  await ensurePermissionRegistry(db, createRequestContext("development"));
  founder = { userId: bootstrap.founderUserId, staffMemberId: null, externalProvider: "local_password", externalSubject: "crm-founder", email: bootstrap.normalizedEmail };
});

describe("PLT-LEAD CRM detail / follow-up", () => {
  it("materializes defaults for new manual Intent and exposes CRM on queue/detail", async () => {
    const created = data(await bo("POST","acquisition/intents",{ phone: phone(), sourceBrand:"PINO_HOUSE", intentKind:"PROGRAM_INTEREST", childAge:8 }));
    const intentId = String(created.intentId);
    const detail = data(await bo("GET","acquisition/intents/"+intentId));
    expect(detail).toMatchObject({
      id:intentId,
      crm:{
        interestArea:"PROGRAM",
        ownerStaffMemberId:null,
        nextFollowUpAt:null,
        followUpState:"UNPLANNED",
        qualificationStatus:"UNQUALIFIED",
        qualificationReason:null,
        version:1,
      },
    });
    const queue = dataArray(await bo("GET","acquisition/intents"));
    expect(queue.find((row)=>row.id===intentId)?.crm).toMatchObject({ interestArea:"PROGRAM", followUpState:"UNPLANNED" });
    expect(await countWhere("acquisition_intent_crm_profiles","intent_id",intentId)).toBe(1);
  });

  it("configures canonical interest/owner/follow-up/qualification replay-safely without changing lifecycle", async () => {
    const created = data(await bo("POST","acquisition/intents",{ phone: phone(), sourceBrand:"PINO_HOUSE", intentKind:"GENERAL_INQUIRY", childAge:null }));
    const intentId = String(created.intentId);
    const refs = await canonicalRefs();
    const key = "crm-config-"+crypto.randomUUID();
    const body = {
      expectedVersion:1,
      interestArea:"ART",
      pathProgramId:refs.pathId,
      productPlanId:refs.planId,
      preferredCenterId:refs.centerId,
      ownerStaffMemberId:refs.staffId,
      nextFollowUpAt:"2026-12-01T03:00:00.000Z",
      qualificationStatus:"QUALIFIED",
      qualificationReason:"Ready for trial",
    };
    const first = await bo("POST","acquisition/intents/"+intentId+"/crm",body,key);
    const replay = await bo("POST","acquisition/intents/"+intentId+"/crm",body,key);
    expect(data(replay)).toEqual(data(first));
    const detail = data(await bo("GET","acquisition/intents/"+intentId));
    expect(detail.status).toBe("SUBMITTED");
    expect(detail.crm).toMatchObject({
      interestArea:"ART",pathProgramId:refs.pathId,productPlanId:refs.planId,preferredCenterId:refs.centerId,
      ownerStaffMemberId:refs.staffId,nextFollowUpAt:"2026-12-01T03:00:00.000Z",qualificationStatus:"QUALIFIED",qualificationReason:"Ready for trial",version:2,
    });
    expect(await auditCount("ACQUISITION_CRM_CONFIGURED",intentId)).toBe(1);
    const audit = await db.prepare("SELECT payload_json FROM audit_events WHERE action='ACQUISITION_CRM_CONFIGURED' AND subject_id=?").bind(intentId).first<{payload_json:string}>();
    expect(audit!.payload_json).not.toContain("Ready for trial");
  });

  it("fails closed for inactive references and NOT_A_FIT without reason", async () => {
    const created = data(await bo("POST","acquisition/intents",{ phone: phone(), sourceBrand:"PINO_HOUSE", intentKind:"GENERAL_INQUIRY", childAge:null }));
    const intentId = String(created.intentId);
    const refs = await canonicalRefs();
    const inactive = createCanonicalId<"staff_member">();
    const at = new Date().toISOString();
    await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'inactive',?,?)").bind(inactive,"Inactive CRM Owner",at,at).run();
    const denied = await bo("POST","acquisition/intents/"+intentId+"/crm",{
      expectedVersion:1,interestArea:"GENERAL",pathProgramId:refs.pathId,productPlanId:refs.planId,preferredCenterId:refs.centerId,
      ownerStaffMemberId:inactive,nextFollowUpAt:null,qualificationStatus:"UNQUALIFIED",qualificationReason:null,
    });
    expect(denied.status).toBe(400);
    expect(await profileVersion(intentId)).toBe(1);
    const missingReason = await bo("POST","acquisition/intents/"+intentId+"/crm",{
      expectedVersion:1,interestArea:"GENERAL",pathProgramId:null,productPlanId:null,preferredCenterId:null,
      ownerStaffMemberId:null,nextFollowUpAt:null,qualificationStatus:"NOT_A_FIT",qualificationReason:null,
    });
    expect(missingReason.status).toBe(400);
    const detail = data(await bo("GET","acquisition/intents/"+intentId));
    expect(detail.status).toBe("SUBMITTED");
  });

  it("adds NOTE and CONTACT_OUTCOME append-only activities with actor provenance and idempotent replay", async () => {
    const created = data(await bo("POST","acquisition/intents",{ phone: phone(), sourceBrand:"PINO_HOUSE", intentKind:"GENERAL_INQUIRY", childAge:null }));
    const intentId = String(created.intentId);
    const noteKey = "crm-note-"+crypto.randomUUID();
    const noteBody = { kind:"NOTE", note:"Phụ huynh muốn học thử cuối tuần.", contactOutcome:null };
    const first = await bo("POST","acquisition/intents/"+intentId+"/activities",noteBody,noteKey);
    const replay = await bo("POST","acquisition/intents/"+intentId+"/activities",noteBody,noteKey);
    expect(data(replay)).toEqual(data(first));
    await bo("POST","acquisition/intents/"+intentId+"/activities",{ kind:"CONTACT_OUTCOME", note:null, contactOutcome:"CALL_BACK" });
    const detail = data(await bo("GET","acquisition/intents/"+intentId));
    const activities = detail.crmActivities as Array<Record<string,unknown>>;
    expect(activities).toHaveLength(2);
    expect(activities.some((item)=>item.kind==="NOTE" && item.note==="Phụ huynh muốn học thử cuối tuần." && item.actorUserId===founder.userId)).toBe(true);
    expect(activities.some((item)=>item.kind==="CONTACT_OUTCOME" && item.contactOutcome==="CALL_BACK")).toBe(true);
    const audit = await db.prepare("SELECT payload_json FROM audit_events WHERE action='ACQUISITION_CRM_ACTIVITY_ADDED' AND subject_id=?").bind(data(first).activityId).first<{payload_json:string}>();
    expect(audit!.payload_json).not.toContain("Phụ huynh");
    expect(await countWhere("acquisition_intent_activities","intent_id",intentId)).toBe(2);
  });

  it("derives follow-up state from explicit timestamp and closure without hidden SLA", async () => {
    const created = data(await bo("POST","acquisition/intents",{ phone: phone(), sourceBrand:"PINO_HOUSE", intentKind:"GENERAL_INQUIRY", childAge:null }));
    const intentId = String(created.intentId);
    const refs = await canonicalRefs();
    await bo("POST","acquisition/intents/"+intentId+"/crm",{
      expectedVersion:1,interestArea:"GENERAL",pathProgramId:null,productPlanId:null,preferredCenterId:null,
      ownerStaffMemberId:refs.staffId,nextFollowUpAt:"2020-01-01T00:00:00.000Z",qualificationStatus:"UNQUALIFIED",qualificationReason:null,
    });
    expect((data(await bo("GET","acquisition/intents/"+intentId)).crm as Record<string,unknown>).followUpState).toBe("OVERDUE");
    await bo("POST","acquisition/intents/"+intentId+"/close",{expectedVersion:1,reason:"Synthetic close"});
    expect((data(await bo("GET","acquisition/intents/"+intentId)).crm as Record<string,unknown>).followUpState).toBe("CLOSED");
  });

  it("catalog returns active/enabled canonical options and schema stores CRM metadata rather than Pancake messages", async () => {
    const refs = await canonicalRefs();
    const catalog = data(await bo("GET","acquisition/crm/catalog"));
    expect((catalog.owners as Array<Record<string,unknown>>).some((x)=>x.id===refs.staffId)).toBe(true);
    expect((catalog.paths as Array<Record<string,unknown>>).some((x)=>x.id===refs.pathId)).toBe(true);
    expect((catalog.centers as Array<Record<string,unknown>>).some((x)=>x.id===refs.centerId)).toBe(true);
    expect((catalog.productPlans as Array<Record<string,unknown>>).some((x)=>x.id===refs.planId)).toBe(true);
    const columns = (await db.prepare("PRAGMA table_info(acquisition_intent_activities)").all<{name:string}>()).results.map((r)=>r.name);
    for (const forbidden of ["message_body","message_id","attachment","pancake_message","conversation_body"]) expect(columns).not.toContain(forbidden);
  });
});

async function bo(method:string,path:string,body?:Record<string,unknown>,idempotencyKey?:string){
  return executeBoAccessAsPrincipal(env,{method,path,...(body===undefined?{}:{body}),...(method==="POST"?{idempotencyKey:idempotencyKey??"crm-"+crypto.randomUUID()}: {})},founder);
}
function data(response:Awaited<ReturnType<typeof executeBoAccessAsPrincipal>>){ return (response.body as {data:Record<string,unknown>}).data; }
function dataArray(response:Awaited<ReturnType<typeof executeBoAccessAsPrincipal>>){ return (response.body as {data:Array<Record<string,unknown>>}).data; }
function phone(){ return "09"+Math.floor(Math.random()*100_000_000).toString().padStart(8,"0"); }
async function profileVersion(intentId:string){ const r=await db.prepare("SELECT version FROM acquisition_intent_crm_profiles WHERE intent_id=?").bind(intentId).first<{version:number}>(); return r?.version??0; }
async function countWhere(table:string,column:string,value:string){ const r=await db.prepare("SELECT count(*) total FROM "+table+" WHERE "+column+"=?").bind(value).first<{total:number}>(); return Number(r?.total??0); }
async function auditCount(action:string,subjectId:string){ const r=await db.prepare("SELECT count(*) total FROM audit_events WHERE action=? AND subject_id=?").bind(action,subjectId).first<{total:number}>(); return Number(r?.total??0); }
async function canonicalRefs(){
  const now=new Date().toISOString();
  let staff=await db.prepare("SELECT id FROM workforce_staff_members WHERE status='active' ORDER BY id LIMIT 1").first<{id:string}>();
  if(!staff){ const id=createCanonicalId<"staff_member">(); await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)").bind(id,"CRM Owner",now,now).run(); staff={id}; }
  const path=await db.prepare("SELECT id FROM path_programs WHERE status='ACTIVE' ORDER BY id LIMIT 1").first<{id:string}>();
  const plan=await db.prepare("SELECT id FROM product_plans WHERE enabled=1 ORDER BY id LIMIT 1").first<{id:string}>();
  let center=await db.prepare("SELECT id FROM centers WHERE status='active' ORDER BY id LIMIT 1").first<{id:string}>();
  if(!center){ const id=createCanonicalId<"center">(); await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)").bind(id,"crm-"+id.slice(-8),"CRM Center",now,now).run(); center={id}; }
  if(!path||!plan) throw new Error("CRM canonical catalog fixtures missing");
  return {staffId:staff.id,pathId:path.id,planId:plan.id,centerId:center.id};
}
