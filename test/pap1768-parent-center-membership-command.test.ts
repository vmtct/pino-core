// PAP-1768 S2 transactional command tests · Epic PAP-1384 SCH-PARENTS-GUARDIANS.
// PAP-2273 · Core migration verification and M3 handoff packet: seed canonical Person/Parent links before CAS/audit assertions.
// Local D1 only. No live auth, Staging, permissions or API route.
import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import {createFounderRequestContext} from "../src/app/request-context";
import {GuardianRelationshipService} from "../src/modules/identity/application/guardian-relationship-service";
import {ParentCenterMembershipCommandService} from "../src/modules/identity/application/parent-center-membership-command-service";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";

type CenterId=CanonicalId<"center">;
type ParentId=CanonicalId<"parent_user">;
const db=env.DB;
const at="2026-11-12T02:00:00.000Z";
const clock=()=>new Date(at);
const service=new ParentCenterMembershipCommandService(db,clock);
const ctx=()=>createFounderRequestContext("development",{actorType:"founder",subject:"pap1768-local-test"});
let serial=0;
const hash=(salt:string)=>(++serial).toString(16).padStart(60,"0")+salt.padStart(4,"0").slice(-4);

async function center(label:string):Promise<CenterId>{
  const id=createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(id,label+"-"+id.slice(-8),label,at,at).run();
  return id;
}
async function parent(initialCenters:CenterId[]):Promise<ParentId>{
  const id=createCanonicalId<"parent_user">(),personId=createCanonicalId<"person">();
  await db.batch([
    db.prepare("INSERT INTO persons(id,full_name,birth_precision,created_at,updated_at,version) VALUES(?,?,'UNKNOWN',?,?,1)")
      .bind(personId,"PAP1768 Atomic Local",at,at),
    db.prepare("INSERT INTO parent_users(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)")
      .bind(id,at,at),
    db.prepare("INSERT INTO person_parent_user_links(parent_user_id,person_id,link_source,created_at) VALUES(?,?,'PARENT_PINORIA_PROVISIONING',?)")
      .bind(id,personId,at),
  ]);
  for(const c of initialCenters){
    await db.prepare("INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at,assigned_by_user_id) VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE',?,?,NULL)")
      .bind(id,c,"local-command-fixture",at).run();
  }
  return id;
}
async function inherited(parentId:ParentId,centerId:CenterId){
  const studentId=createCanonicalId<"student_profile">(),personId=createCanonicalId<"person">();
  await db.batch([
    db.prepare("INSERT INTO persons(id,full_name,birth_year,birth_precision,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY',?,?,1)")
      .bind(personId,"PAP1768 Local Student",at,at),
    db.prepare("INSERT INTO student_profiles(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)")
      .bind(studentId,at,at),
    db.prepare("INSERT INTO person_student_profile_links(student_profile_id,person_id,link_source,created_at) VALUES(?,?,'STUDENT_PINORIA_PROVISIONING',?)")
      .bind(studentId,personId,at),
  ]);
  await db.prepare("INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) VALUES(?,?,'FOUNDER_LEGACY',?,?)")
    .bind(studentId,centerId,"local-inherited-fixture",at).run();
  await new GuardianRelationshipService(db).create(ctx(),{
    studentId,parentUserId:parentId,relationshipType:"PARENT",isPrimaryGuardian:true,
    effectiveFrom:"2026-11-01T00:00:00.000Z",
  });
}
const command=(parentId:ParentId,a:CenterId,writable:CenterId[],desired:CenterId[],version=1)=>({
  parentId,selectedCenterId:a,grantedWriteCenterIds:writable,requestedWritableDirectCenterIds:desired,
  expectedVersion:version,idempotencyKeyHash:hash("a"),requestFingerprint:hash("f"),
});
async function state(id:ParentId){
  const p=await db.prepare("SELECT version FROM parent_users WHERE id=?").bind(id).first<{version:number}>();
  const direct=(await db.prepare("SELECT center_id,status FROM parent_center_affiliations WHERE parent_user_id=? ORDER BY center_id")
    .bind(id).all<{center_id:string;status:string}>()).results;
  const audit=(await db.prepare("SELECT action,payload_json FROM audit_events WHERE subject_type='parent_user' AND subject_id=? AND action='identity.parent_center_membership_updated'")
    .bind(id).all<{action:string;payload_json:string}>()).results;
  const receipts=(await db.prepare("SELECT command_scope FROM command_receipts WHERE subject_id=? AND command_scope LIKE 'identity.parent.cm.v%'")
    .bind(id).all<{command_scope:string}>()).results;
  return {version:p?.version,direct,audit,receipts};
}

describe("PAP-1768 S2 internal atomic Parent Center command (not exposed)",()=>{
  it("adds a Center with one version bump, one receipt and redacted atomic audit",async()=>{
    const a=await center("S2-A"),b=await center("S2-B"),p=await parent([a]);
    const result=await service.execute(ctx(),command(p,a,[a,b],[a,b]));
    expect(result).toEqual({parentId:p,version:2,addedCenterIds:[b],removedCenterIds:[],changed:true});
    const s=await state(p);
    expect(s.version).toBe(2);
    expect(s.direct.filter(x=>x.status==="ACTIVE").map(x=>x.center_id).sort()).toEqual([a,b].sort());
    expect(s.audit).toHaveLength(1);
    expect(s.receipts.map(x=>x.command_scope)).toEqual(["identity.parent.cm.v1"]);
    const payload=JSON.parse(s.audit[0]?.payload_json??"{}") as Record<string,unknown>;
    expect(payload.addedCenterIds).toEqual([b]);
    expect(JSON.stringify(payload)).not.toContain("PAP1768 Atomic Local");
  });

  it("preserves other direct memberships when only one Center is writable",async()=>{
    const a=await center("S2-Revoke-A"),b=await center("S2-Revoke-B"),p=await parent([a,b]);
    const result=await service.execute(ctx(),command(p,a,[a],[]));
    expect(result.removedCenterIds).toEqual([a]);
    const s=await state(p);
    expect(s.direct.find(x=>x.center_id===a)?.status).toBe("REVOKED");
    expect(s.direct.find(x=>x.center_id===b)?.status).toBe("ACTIVE");
    expect(s.audit).toHaveLength(1);
  });

  it("reactivates a previously revoked affiliation via UPSERT, with second version-scoped receipt",async()=>{
    const a=await center("S2-Regrant-A"),b=await center("S2-Regrant-B"),p=await parent([a,b]);
    await service.execute(ctx(),command(p,a,[a,b],[b]));
    const out=await service.execute(ctx(),command(p,b,[a,b],[a,b],2));
    expect(out.addedCenterIds).toEqual([a]);
    const s=await state(p);
    expect(s.version).toBe(3);
    expect(s.direct.find(x=>x.center_id===a)?.status).toBe("ACTIVE");
    expect(s.receipts.map(x=>x.command_scope).sort()).toEqual(["identity.parent.cm.v1","identity.parent.cm.v2"]);
    expect(s.audit).toHaveLength(2);
  });

  it("rejects out-of-grant Center additions and does not audit/write",async()=>{
    const a=await center("S2-Allowed"),b=await center("S2-NoGrant"),p=await parent([a]);
    await expect(service.execute(ctx(),command(p,a,[a],[a,b])))
      .rejects.toMatchObject({httpStatus:403});
    const s=await state(p);
    expect(s.version).toBe(1);expect(s.audit).toHaveLength(0);
    expect(s.direct).toHaveLength(1);
  });

  it("denies a selected Center where the Parent is not visible",async()=>{
    const a=await center("S2-HasParent"),b=await center("S2-Foreign"),p=await parent([a]);
    await expect(service.execute(ctx(),command(p,b,[b],[b])))
      .rejects.toMatchObject({httpStatus:403});
    expect((await state(p)).version).toBe(1);
  });

  it("rejects final affiliation removal, preserving version and audit",async()=>{
    const a=await center("S2-Last"),p=await parent([a]);
    await expect(service.execute(ctx(),command(p,a,[a],[])))
      .rejects.toMatchObject({httpStatus:409});
    const s=await state(p);
    expect(s.version).toBe(1);expect(s.audit).toHaveLength(0);
  });

  it("allows direct revocation when an active inherited Student affiliation remains",async()=>{
    const a=await center("S2-Inherited"),p=await parent([a]);await inherited(p,a);
    const out=await service.execute(ctx(),command(p,a,[a],[]));
    expect(out.changed).toBe(true);
    const s=await state(p);
    expect(s.direct[0]?.status).toBe("REVOKED");
    expect(s.version).toBe(2);
  });

  it("safe same-key replay has no extra audit; changed same-key fingerprint conflicts",async()=>{
    const a=await center("S2-Replay-A"),b=await center("S2-Replay-B"),p=await parent([a]);
    const req=command(p,a,[a,b],[a,b]);
    const first=await service.execute(ctx(),req);
    expect(await service.execute(ctx(),req)).toEqual(first);
    expect((await state(p)).audit).toHaveLength(1);
    await expect(service.execute(ctx(),{...req,requestFingerprint:hash("b")}))
      .rejects.toMatchObject({httpStatus:409});
    expect((await state(p)).version).toBe(2);
  });

  it("denies replay after the caller lost the write grant to a changed Center",async()=>{
    const a=await center("S2-Replay-Loss-A"),b=await center("S2-Replay-Loss-B"),
      p=await parent([a]);
    const req=command(p,a,[a,b],[a,b]);
    await service.execute(ctx(),req);
    // Same idempotency key and fingerprint, but the authenticated layer
    // no longer grants B. A stale cached receipt must not bypass its policy.
    await expect(service.execute(ctx(),{...req,grantedWriteCenterIds:[a]}))
      .rejects.toMatchObject({httpStatus:403});
    const s=await state(p);
    expect(s.version).toBe(2);
    expect(s.audit).toHaveLength(1);
  });

  it("rejects stale version without creating receipt, audit or modifying membership",async()=>{
    const a=await center("S2-Stale-A"),b=await center("S2-Stale-B"),p=await parent([a]);
    await service.execute(ctx(),command(p,a,[a,b],[a,b]));
    await expect(service.execute(ctx(),command(p,a,[a,b],[a],1)))
      .rejects.toMatchObject({httpStatus:409});
    const s=await state(p);
    expect(s.version).toBe(2);expect(s.audit).toHaveLength(1);
  });

  it("rejects anonymous context before reading/writing Parent identity",async()=>{
    const a=await center("S2-Anon"),p=await parent([a]);
    const req=command(p,a,[a],[a]);
    await expect(service.execute({requestId:createCanonicalId<"request">(),environment:"development"},req))
      .rejects.toMatchObject({httpStatus:403});
    expect((await state(p)).audit).toHaveLength(0);
  });

  it("atomically swaps direct A for C while retaining B in one audited version",async()=>{
    const a=await center("S2-Mix-A"),b=await center("S2-Mix-B"),
      c=await center("S2-Mix-C"),p=await parent([a,b]);
    const result=await service.execute(ctx(),command(p,a,[a,b,c],[b,c]));
    expect(result.addedCenterIds).toEqual([c]);
    expect(result.removedCenterIds).toEqual([a]);
    const s=await state(p);
    expect(s.version).toBe(2);
    expect(s.direct.filter(x=>x.status==="ACTIVE").map(x=>x.center_id).sort()).toEqual([b,c].sort());
    expect(s.audit).toHaveLength(1);
    expect(s.receipts).toHaveLength(1);
  });

  it("rolls back Parent version, affiliations and receipt when audit insert aborts",async()=>{
    const a=await center("S2-Fault-A"),b=await center("S2-Fault-B"),p=await parent([a]);
    await db.prepare(
      "CREATE TRIGGER pap1768_audit_fault BEFORE INSERT ON audit_events "+
      "WHEN NEW.action='identity.parent_center_membership_updated' "+
      "BEGIN SELECT RAISE(ABORT,'PAP1768_AUDIT_FAULT'); END"
    ).run();
    try{
      await expect(service.execute(ctx(),command(p,a,[a,b],[a,b]))).rejects.toThrow();
      const s=await state(p);
      expect(s.version).toBe(1);
      expect(s.direct).toHaveLength(1);
      expect(s.audit).toHaveLength(0);
      expect(s.receipts).toHaveLength(0);
    }finally{
      await db.prepare("DROP TRIGGER IF EXISTS pap1768_audit_fault").run();
    }
  });
});
