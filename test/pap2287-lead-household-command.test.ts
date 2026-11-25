import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import draft from "./fixtures/pap2287/lead-household-MIG-TBD.sql?raw";
import { LeadHouseholdCommandService } from "../src/modules/acquisition/application/lead-household-command-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { createRequestContext,type RequestContext } from "../src/app/request-context";
const db=env.DB;
const actor=createCanonicalId<"access_user">();
const context:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId:actor,subject:"fixture"}};
const service=new LeadHouseholdCommandService(db,"synthetic-command-test-key-not-for-deployment");
const global={global:true,centerIds:[]},A=createCanonicalId<"center">(), B=createCanonicalId<"center">();
const scope={global:false,centerIds:[A,B]};
const at="2026-11-25T00:00:00.000Z";
let n=0;
async function seed(centers:(string|null)[]=[]){
  const id=createCanonicalId(),phone="090001"+String(++n).padStart(4,"0");
  await db.prepare("INSERT INTO acquisition_leads(id,contact_type,normalized_contact_value,status,created_at,updated_at,version) VALUES(?,'PHONE',?,'ACTIVE',?,?,1)").bind(id,phone,at,at).run();
  for(const c of centers)await db.prepare("INSERT INTO acquisition_intents(id,lead_id,source_brand,source_surface,intent_kind,provenance_json,status,created_at,updated_at,version) VALUES(?,?,'PINO_HOUSE','STAFF','GENERAL_INQUIRY',?,'SUBMITTED',?,?,1)").bind(createCanonicalId(),id,JSON.stringify(c?{centerId:c}:{}),at,at).run();
  return {id,phone};
}
const command=(phone:string,expectedVersion=1,idempotencyKey="key")=>({expectedVersion,idempotencyKey,contact:{phone,contactDisplayName:"Synthetic contact"}});
beforeAll(async()=>{for(const statement of draft.split(/;\s*(?=(?:ALTER|CREATE|$))/).filter(s=>s.trim()))await db.prepare(statement).run();});
describe("PAP-2287 atomic contact command",()=>{
  it("updates and replays exactly, supports repeated edits, retains audit without contact PII",async()=>{
    const {id,phone}=await seed([A]);
    const first=await service.updateContact(context,scope,id,command(phone));
    expect(first.version).toBe(2);
    expect(await service.updateContact(context,scope,id,command(phone))).toEqual(first);
    await expect(service.updateContact(context,scope,id,command(phone,2))).rejects.toMatchObject({httpStatus:409});
    expect((await service.updateContact(context,scope,id,command(phone,2,"second"))).version).toBe(3);
    const audit=await db.prepare("SELECT payload_json FROM audit_events WHERE subject_id=? AND action='ACQUISITION_LEAD_CONTACT_UPDATED'").bind(id).all<{payload_json:string}>();
    expect(audit.results).toHaveLength(2);
    expect(audit.results.every(r=>!r.payload_json.includes(phone)&&!r.payload_json.includes("Synthetic contact"))).toBe(true);
  });
  it("denies mixed, unassigned and wrong scope without changing version",async()=>{
    for(const centers of [[A,B],[],[A,null]]){const {id,phone}=await seed(centers);await expect(service.updateContact(context,scope,id,command(phone))).rejects.toMatchObject({httpStatus:404});}
    const {id,phone}=await seed([A]);await expect(service.updateContact(context,{global:false,centerIds:[B]},id,command(phone))).rejects.toMatchObject({httpStatus:404});
    await expect(service.updateContact(createRequestContext("development"),global,id,command(phone))).rejects.toMatchObject({httpStatus:403});
  });
  it("rejects collision and stale version with no receipt",async()=>{
    const a=await seed(),b=await seed();
    await expect(service.updateContact(context,global,a.id,command(b.phone))).rejects.toMatchObject({httpStatus:409});
    await expect(service.updateContact(context,global,a.id,command(a.phone,2))).rejects.toMatchObject({httpStatus:409});
    expect(await db.prepare("SELECT count(*) n FROM acquisition_lead_command_receipts WHERE lead_id=?").bind(a.id).first<number>("n")).toBe(0);
  });
  it("concurrent different keys yield one CAS winner; same key returns identical receipt",async()=>{
    const a=await seed();const results=await Promise.allSettled([service.updateContact(context,global,a.id,command(a.phone,1,"a")),service.updateContact(context,global,a.id,command(a.phone,1,"b"))]);
    expect(results.filter(r=>r.status==="fulfilled")).toHaveLength(1);
    const b=await seed();const both=await Promise.all([service.updateContact(context,global,b.id,command(b.phone)),service.updateContact(context,global,b.id,command(b.phone))]);
    expect(both[0]).toEqual(both[1]);expect(both[0]?.version).toBe(2);
  });
});

describe("PAP-2287 atomic member commands",()=>{
  const member={displayName:"Fixture member",intendedRoles:["STUDENT","GUEST"],reportedAge:8};
  const input=(expectedVersion:number,idempotencyKey:string)=>({expectedVersion,idempotencyKey});
  it("adds, edits, explicitly associates primary and retires without deleting",async()=>{
    const a=await seed([A]);
    const added=await service.addMember(context,scope,a.id,{...input(1,"add"),member});
    expect(added.version).toBe(2);
    expect(await service.addMember(context,scope,a.id,{...input(1,"add"),member})).toEqual(added);
    const m=added.memberId!;
    expect((await service.updateMember(context,scope,a.id,m,{...input(2,"edit"),member:{...member,displayName:"Updated"}})).version).toBe(3);
    expect((await service.setPrimaryMember(context,scope,a.id,{...input(3,"primary"),memberId:m})).version).toBe(4);
    await expect(service.retireMember(context,scope,a.id,m,input(4,"retire"))).rejects.toMatchObject({httpStatus:409});
    expect((await service.setPrimaryMember(context,scope,a.id,{...input(4,"clear"),memberId:null})).version).toBe(5);
    expect((await service.retireMember(context,scope,a.id,m,input(5,"retire"))).version).toBe(6);
    expect(await db.prepare("SELECT status FROM acquisition_lead_members WHERE id=?").bind(m).first<string>("status")).toBe("RETIRED");
    await expect(service.updateMember(context,scope,a.id,m,{...input(6,"edit2"),member})).rejects.toMatchObject({httpStatus:409});
  });
  it("rejects cross-lead and foreign scope, preserves active relationship endpoints",async()=>{
    const a=await seed([A]),b=await seed([B]);
    const m=(await service.addMember(context,scope,a.id,{...input(1,"m"),member})).memberId!;
    const other=(await service.addMember(context,scope,a.id,{...input(2,"other"),member})).memberId!;
    await expect(service.setPrimaryMember(context,scope,b.id,{...input(1,"bad"),memberId:m})).rejects.toMatchObject({httpStatus:409});
    await expect(service.updateMember(context,{global:false,centerIds:[B]},a.id,m,{...input(3,"edit"),member})).rejects.toMatchObject({httpStatus:404});
    await db.prepare("UPDATE acquisition_lead_members SET intended_roles_json=? WHERE id=?").bind('["PARENT"]',m).run();
    await db.prepare("UPDATE acquisition_leads SET primary_contact_member_id=? WHERE id=?").bind(m,a.id).run();
    await db.prepare("INSERT INTO acquisition_lead_relationship_intents(id,lead_id,from_member_id,to_member_id,relation_label,status,created_at,updated_at) VALUES(?,?,?,?,?,'DECLARED',?,?)").bind(createCanonicalId(),a.id,m,other,"Fixture",at,at).run();
    await expect(service.retireMember(context,scope,a.id,m,input(3,"retire"))).rejects.toMatchObject({httpStatus:409});
    expect(await db.prepare("SELECT version FROM acquisition_leads WHERE id=?").bind(a.id).first<number>("version")).toBe(3);
  });
  it("rolls back receipt and member on final audit failure",async()=>{
    const a=await seed();
    await db.prepare("CREATE TRIGGER pap2287_test_audit_failure BEFORE INSERT ON audit_events WHEN NEW.action='ACQUISITION_LEAD_MEMBER_CREATED' BEGIN SELECT RAISE(ABORT,'fixture audit failure'); END").run();
    try{await expect(service.addMember(context,global,a.id,{...input(1,"fail"),member})).rejects.toThrow();}finally{await db.prepare("DROP TRIGGER pap2287_test_audit_failure").run();}
    expect(await db.prepare("SELECT count(*) n FROM acquisition_lead_members WHERE lead_id=?").bind(a.id).first<number>("n")).toBe(0);
    expect(await db.prepare("SELECT count(*) n FROM acquisition_lead_command_receipts WHERE lead_id=?").bind(a.id).first<number>("n")).toBe(0);
    expect(await db.prepare("SELECT version FROM acquisition_leads WHERE id=?").bind(a.id).first<number>("version")).toBe(1);
  });
  it("does not replay after aggregate becomes mixed and isolates actor keys",async()=>{
    const a=await seed([A]);
    const i={...input(1,"same"),member};
    const first=await service.addMember(context,scope,a.id,i);
    const secondContext:RequestContext={...context,actor:{actorType:"user",actorId:createCanonicalId<"access_user">(),subject:"other fixture"}};
    await expect(service.addMember(secondContext,scope,a.id,i)).rejects.toMatchObject({httpStatus:409});
    await db.prepare("INSERT INTO acquisition_intents(id,lead_id,source_brand,source_surface,intent_kind,provenance_json,status,created_at,updated_at,version) VALUES(?,?,'PINO_HOUSE','STAFF','GENERAL_INQUIRY',?,'SUBMITTED',?,?,1)").bind(createCanonicalId(),a.id,JSON.stringify({centerId:B}),at,at).run();
    await expect(service.addMember(context,scope,a.id,i)).rejects.toMatchObject({httpStatus:404});
    expect(await service.addMember(context,global,a.id,i)).toEqual(first);
  });
});

describe("PAP-2287 atomic relationship declarations",()=>{
  const member={displayName:"Fixture member",intendedRoles:["STUDENT"]};
  const input=(expectedVersion:number,idempotencyKey:string)=>({expectedVersion,idempotencyKey});
  async function household(centers=[A]){
    const a=await seed(centers);
    const from=(await service.addMember(context,global,a.id,{...input(1,"from"),member})).memberId!;
    const to=(await service.addMember(context,global,a.id,{...input(2,"to"),member})).memberId!;
    await db.prepare("UPDATE acquisition_lead_members SET intended_roles_json=? WHERE id=?").bind('["PARENT"]',from).run();
    await db.prepare("UPDATE acquisition_leads SET primary_contact_member_id=? WHERE id=?").bind(from,a.id).run();
    return {id:a.id,from,to,relationship:{fromMemberId:from,toMemberId:to,relationLabel:"Declared parent"}};
  }
  it("adds, edits, confirms declaration, retires and preserves provenance",async()=>{
    const a=await household();
    const declaration={...input(3,"relation"),relationship:a.relationship};
    const created=await service.addRelationship(context,scope,a.id,declaration);
    expect(created.version).toBe(4);
    expect(await service.addRelationship(context,scope,a.id,declaration)).toEqual(created);
    const r=created.relationshipId;
    await expect(service.addRelationship(context,scope,a.id,{...input(4,"duplicate"),relationship:a.relationship})).rejects.toMatchObject({httpStatus:409});
    const revised={...a.relationship,relationLabel:"Declared guardian"};
    expect((await service.updateRelationship(context,scope,a.id,r,{...input(4,"edit"),relationship:revised})).version).toBe(5);
    expect((await service.confirmRelationship(context,scope,a.id,r,input(5,"confirm"))).version).toBe(6);
    await expect(service.updateRelationship(context,scope,a.id,r,{...input(6,"edit-confirmed"),relationship:a.relationship})).rejects.toMatchObject({httpStatus:409});
    await expect(service.retireMember(context,scope,a.id,a.from,input(6,"blocked"))).rejects.toMatchObject({httpStatus:409});
    expect((await service.retireRelationship(context,scope,a.id,r,input(6,"retire"))).version).toBe(7);
    const row=await db.prepare("SELECT status,confirmed_by,relation_label FROM acquisition_lead_relationship_intents WHERE id=?").bind(r).first<{status:string;confirmed_by:string;relation_label:string}>();
    expect(row).toEqual({status:"RETIRED",confirmed_by:actor,relation_label:"Declared guardian"});
    expect((await service.retireMember(context,scope,a.id,a.to,input(7,"retire-member"))).version).toBe(8);
  });
  it("rejects self, foreign and retired endpoints and unauthorized aggregate",async()=>{
    const a=await household(), b=await household([B]);
    await expect(service.addRelationship(context,scope,a.id,{...input(3,"self"),relationship:{...a.relationship,toMemberId:a.from}})).rejects.toMatchObject({httpStatus:400});
    await expect(service.addRelationship(context,scope,a.id,{...input(3,"foreign"),relationship:{...a.relationship,toMemberId:b.to}})).rejects.toMatchObject({httpStatus:409});
    await expect(service.addRelationship(context,{global:false,centerIds:[B]},a.id,{...input(3,"denied"),relationship:a.relationship})).rejects.toMatchObject({httpStatus:404});
    await service.retireMember(context,scope,a.id,a.to,input(3,"retire"));
    await expect(service.addRelationship(context,scope,a.id,{...input(4,"retired"),relationship:a.relationship})).rejects.toMatchObject({httpStatus:409});
  });
  it("rejects wrong direction, adult or unknown Guest and protects active roles; accepts observed minor Guest",async()=>{
    const a=await household();
    await expect(service.addRelationship(context,scope,a.id,{...input(3,"reverse"),relationship:{...a.relationship,fromMemberId:a.to,toMemberId:a.from}})).rejects.toMatchObject({httpStatus:409});
    for(const [i,reportedAge] of [18,null,8].entries()){
      const updated=await service.updateMember(context,scope,a.id,a.to,{...input(3+i,"guest-"+i),member:{displayName:"Guest fixture",intendedRoles:["GUEST"],reportedAge}});expect(updated.version).toBe(4+i);
      if(i<2)await expect(service.addRelationship(context,scope,a.id,{...input(4+i,"invalid-"+i),relationship:a.relationship})).rejects.toMatchObject({httpStatus:409});
    }
    const relation=await service.addRelationship(context,scope,a.id,{...input(6,"minor"),relationship:a.relationship});expect(relation.version).toBe(7);
    await expect(service.updateMember(context,scope,a.id,a.to,{...input(7,"adult"),member:{displayName:"Guest fixture",intendedRoles:["GUEST"],reportedAge:18}})).rejects.toMatchObject({httpStatus:409});
    await expect(service.updateMember(context,scope,a.id,a.from,{...input(7,"remove-parent"),member})).rejects.toMatchObject({httpStatus:409});
    const future=new LeadHouseholdCommandService(db,"synthetic-command-test-key-not-for-deployment",()=>new Date("2050-01-01T00:00:00.000Z"));
    await expect(future.confirmRelationship(context,scope,a.id,relation.relationshipId,input(7,"stale"))).rejects.toMatchObject({httpStatus:409});
    expect((await future.retireRelationship(context,scope,a.id,relation.relationshipId,input(7,"retire-stale"))).version).toBe(8);
  });
  it("rolls back a failed declaration audit without changing aggregate version",async()=>{
    const a=await household();
    await db.prepare("CREATE TRIGGER pap2287_test_relation_failure BEFORE INSERT ON audit_events WHEN NEW.action='ACQUISITION_LEAD_RELATIONSHIP_CREATED' BEGIN SELECT RAISE(ABORT,'fixture relation audit failure'); END").run();
    try{await expect(service.addRelationship(context,scope,a.id,{...input(3,"fail"),relationship:a.relationship})).rejects.toThrow();}finally{await db.prepare("DROP TRIGGER pap2287_test_relation_failure").run();}
    expect(await db.prepare("SELECT count(*) n FROM acquisition_lead_relationship_intents WHERE lead_id=?").bind(a.id).first<number>("n")).toBe(0);
    expect(await db.prepare("SELECT version FROM acquisition_leads WHERE id=?").bind(a.id).first<number>("version")).toBe(3);
  });
});

describe("PAP-2287 atomic create/reuse",()=>{
  const member={displayName:"Primary",intendedRoles:["PARENT","STUDENT"]};
  it("creates unassigned aggregate with explicit primary and no invented history; replay and normalized reuse",async()=>{
    const data={idempotencyKey:"create-1",contact:{phone:"0900999011",contactDisplayName:"Contact"},members:[member,{displayName:"Child",intendedRoles:["STUDENT"],reportedAge:8}],primaryMemberIndex:0};
    const r=await service.createOrReuse(context,global,data);
    expect(r.created).toBe(true);expect(r.version).toBe(1);
    expect(await service.createOrReuse(context,global,data)).toEqual(r);
    expect(await db.prepare("SELECT count(*) n FROM acquisition_lead_members WHERE lead_id=?").bind(r.leadId).first<number>("n")).toBe(2);
    expect(await db.prepare("SELECT primary_contact_member_id FROM acquisition_leads WHERE id=?").bind(r.leadId).first<string>("primary_contact_member_id")).toBeTruthy();
    expect(await db.prepare("SELECT count(*) n FROM acquisition_intents WHERE lead_id=?").bind(r.leadId).first<number>("n")).toBe(0);
    expect(await service.createOrReuse(context,global,{idempotencyKey:"reuse-1",contact:{phone:"+84 900 999 011"}})).toEqual({...r,created:false});
    await expect(service.createOrReuse(context,global,{...data,idempotencyKey:"no-overwrite"})).rejects.toMatchObject({httpStatus:409});
    await expect(service.createOrReuse(context,global,{...data,contact:{phone:"0900999012"}})).rejects.toMatchObject({httpStatus:409});
    expect(await db.prepare("SELECT count(*) n FROM acquisition_leads WHERE normalized_contact_value='0900999012'").first<number>("n")).toBe(0);
  });
  it("Center can reuse authorized active lead only, not create unassigned or enumerate other phones",async()=>{
    const own=await seed([A]), foreign=await seed([B]);
    const local={global:false,centerIds:[A]};
    expect(await service.createOrReuse(context,local,{idempotencyKey:"own",contact:{phone:own.phone}})).toEqual({leadId:own.id,version:1,created:false});
    for(const phone of [foreign.phone,"0900999013"])await expect(service.createOrReuse(context,local,{idempotencyKey:"denied-"+phone,contact:{phone}})).rejects.toMatchObject({httpStatus:404});
    expect(await db.prepare("SELECT count(*) n FROM acquisition_leads WHERE normalized_contact_value='0900999013'").first<number>("n")).toBe(0);
  });
  it("rolls back new Lead and receipt on audit failure",async()=>{
    await db.prepare("CREATE TRIGGER pap2287_test_create_failure BEFORE INSERT ON audit_events WHEN NEW.action='ACQUISITION_LEAD_CREATED_OR_REUSED' BEGIN SELECT RAISE(ABORT,'fixture create audit failure'); END").run();
    try{await expect(service.createOrReuse(context,global,{idempotencyKey:"rollback",contact:{phone:"0900999014"},members:[member],primaryMemberIndex:0})).rejects.toThrow();}finally{await db.prepare("DROP TRIGGER pap2287_test_create_failure").run();}
    expect(await db.prepare("SELECT count(*) n FROM acquisition_leads WHERE normalized_contact_value='0900999014'").first<number>("n")).toBe(0);
  });
  it("concurrent same key creates one aggregate and returns same receipt",async()=>{
    const data={idempotencyKey:"race-create",contact:{phone:"0900999015"}};
    const r=await Promise.all([service.createOrReuse(context,global,data),service.createOrReuse(context,global,data)]);
    expect(r[0]).toEqual(r[1]);expect(r[0]?.created).toBe(true);
    expect(await db.prepare("SELECT count(*) n FROM acquisition_leads WHERE normalized_contact_value='0900999015'").first<number>("n")).toBe(1);
  });
});

describe("PAP-2287 primary and multi-interest consistency",()=>{
  it("preserves legacy Parent candidates independently of explicit primary and multi-interest",async()=>{
    const a=await seed([A]);const parent={displayName:"Parent",intendedRoles:["PARENT"]};const base={displayName:"Candidate",intendedRoles:["STUDENT"],interestKinds:["AFTERSCHOOL_ART","MYTIME_PIANO"]};
    const p=(await service.addMember(context,scope,a.id,{expectedVersion:1,idempotencyKey:"parent",member:parent})).memberId!;
    const m=(await service.addMember(context,scope,a.id,{expectedVersion:2,idempotencyKey:"member",member:base})).memberId!;
    await service.updateMember(context,scope,a.id,m,{expectedVersion:3,idempotencyKey:"not-primary",member:{...parent,interestKinds:base.interestKinds}});
    await service.setPrimaryMember(context,scope,a.id,{expectedVersion:4,idempotencyKey:"primary",memberId:m});
    await service.setPrimaryMember(context,scope,a.id,{expectedVersion:5,idempotencyKey:"switch",memberId:p});
    await service.setPrimaryMember(context,scope,a.id,{expectedVersion:6,idempotencyKey:"clear",memberId:null});
    expect(await db.prepare("SELECT primary_contact_member_id FROM acquisition_leads WHERE id=?").bind(a.id).first("primary_contact_member_id")).toBeNull();
    expect(await db.prepare("SELECT intended_roles_json FROM acquisition_lead_members WHERE id=?").bind(p).first("intended_roles_json")).toBe(JSON.stringify(parent.intendedRoles));
    expect(await db.prepare("SELECT interest_kinds_json FROM acquisition_lead_members WHERE id=?").bind(m).first<string>("interest_kinds_json")).toBe(JSON.stringify(base.interestKinds));
  });
});


describe("PAP-2287 secret rotation safety",()=>{
  const rotated=new LeadHouseholdCommandService(db,"synthetic-rotated-secret-not-for-deployment");
  it("does not turn an old create key into a new Lead after rotation",async()=>{
    const first={idempotencyKey:crypto.randomUUID(),contact:{phone:"0900999781"}};
    const original=await service.createOrReuse(context,global,first);
    await expect(rotated.createOrReuse(context,global,first)).rejects.toMatchObject({httpStatus:409});
    await expect(rotated.createOrReuse(context,global,{...first,contact:{phone:"0900999782"}})).rejects.toMatchObject({httpStatus:409});
    expect(await db.prepare("SELECT count(*) n FROM acquisition_leads WHERE normalized_contact_value=?").bind("0900999782").first<number>("n")).toBe(0);
    expect((await rotated.createOrReuse(context,global,{idempotencyKey:crypto.randomUUID(),contact:{phone:"0900999783"}})).leadId).not.toBe(original.leadId);
  });
  it("rejects old member and contact keys even with updated aggregate version",async()=>{
    const a=await seed();const key=crypto.randomUUID();const member={displayName:"Synthetic candidate",intendedRoles:["STUDENT"]};
    await service.addMember(context,global,a.id,{expectedVersion:1,idempotencyKey:key,member});
    await expect(rotated.addMember(context,global,a.id,{expectedVersion:2,idempotencyKey:key,member})).rejects.toMatchObject({httpStatus:409});
    const k=crypto.randomUUID();await service.updateContact(context,global,a.id,command(a.phone,2,k));
    await expect(rotated.updateContact(context,global,a.id,command(a.phone,3,k))).rejects.toMatchObject({httpStatus:409});
    expect(await db.prepare("SELECT count(*) n FROM acquisition_lead_members WHERE lead_id=?").bind(a.id).first<number>("n")).toBe(1);
    expect(await db.prepare("SELECT version FROM acquisition_leads WHERE id=?").bind(a.id).first<number>("version")).toBe(3);
    expect((await rotated.updateContact(context,global,a.id,command(a.phone,3,crypto.randomUUID()))).version).toBe(4);
  });
});
