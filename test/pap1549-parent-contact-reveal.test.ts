import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { GuardianRelationshipService } from "../src/modules/identity/application/guardian-relationship-service";
import { ParentContactRevealService } from "../src/modules/identity/application/parent-contact-reveal-service";
import { ParentDetailReadService } from "../src/modules/identity/application/parent-detail-read-service";
import { getPermissionDefinition } from "../src/modules/access-control/domain/permission-registry";
import { dispatchLearnerLifecycleTransport } from "../src/transport/bo/learner-lifecycle-transport";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessService } from "../src/modules/access-control/application/access-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";

const db=env.DB;
const ctx=()=>createRequestContext("development");
const at="2026-11-06T00:00:00.000Z";
const clock=()=>new Date("2026-11-07T01:40:00.000Z");

async function makeCenter(name:string) {
  const centerId=createCanonicalId<"center">();
  await db.prepare(
    "INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) " +
    "VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)"
  ).bind(centerId,"pap1549-reveal-"+name+"-"+centerId.slice(-6),"Reveal "+name,at,at).run();
  return centerId;
}
async function fixture(suffix:string,linked=true) {
  const centerId=await makeCenter(suffix);
  const value="pap1549-reveal-"+suffix+"@example.invalid";
  const parent=await new ParentUserService(db).create(ctx(),{
    displayName:"PAP1549 Reveal Parent "+suffix,
    contacts:[{identifierType:"EMAIL",value,isPrimary:true,verified:true}],
  });
  const contact=(await new ParentUserService(db).listContacts(parent.id))[0]!;
  if(!linked) return {centerId,parent,contact,value,link:null};
  const student=await new StudentProfileService(db).create(ctx(),{
    displayName:"PAP1549 Reveal Student "+suffix,
    birthYear:2018,birthMonth:6,birthDay:null,birthPrecision:"YEAR_MONTH",
  });
  const link=await new GuardianRelationshipService(db).create(ctx(),{
    studentId:student.id,parentUserId:parent.id,relationshipType:"PARENT",
    isPrimaryGuardian:true,effectiveFrom:at,
  });
  await db.prepare(
    "INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) " +
    "VALUES(?,?,'FOUNDER_LEGACY',?,?)"
  ).bind(student.id,centerId,"PAP1549-reveal-fixture",at).run();
  return {centerId,parent,contact,value,link};
}
const reveal=new ParentContactRevealService(db,clock);
const auditCount=async(contactId:string)=>{
  const row=await db.prepare(
    "SELECT count(*) AS n FROM audit_events WHERE subject_id=? AND action='identity.parent_contact_identifier_revealed'"
  ).bind(contactId).first<{n:number}>();
  return Number(row?.n??0);
};

describe("PAP-1549 / SCH-PARENTS-GUARDIANS — explicit PII reveal",()=>{
  it("reveals exactly one eligible contact and audits disclosure without raw PII",async()=>{
    const f=await fixture("allowed");
    const result=await reveal.reveal(ctx(),{
      parentUserId:f.parent.id,contactIdentifierId:f.contact.id,selectedCenterId:f.centerId,
    });
    expect(result).toEqual({id:f.contact.id,type:"EMAIL",value:f.value});
    expect(await auditCount(f.contact.id)).toBe(1);
    const audit=await db.prepare(
      "SELECT payload_json FROM audit_events WHERE subject_id=? AND action='identity.parent_contact_identifier_revealed'"
    ).bind(f.contact.id).first<{payload_json:string}>();
    expect(audit?.payload_json).toContain(f.parent.id);
    expect(audit?.payload_json).toContain(f.centerId);
    expect(audit?.payload_json).not.toContain(f.value);
    const detail=await new ParentDetailReadService(db).detail({
      parentId:f.parent.id,centerIds:[f.centerId],auditAuthorized:false,now:clock().toISOString(),
    });
    expect(JSON.stringify(detail)).not.toContain(f.value);
    expect(detail?.contacts[0]?.maskedValue).not.toBe(f.value);
  });

  it("never reveals unlinked Parent or Parent outside the selected Center, and appends no audit",async()=>{
    const unlinked=await fixture("unlinked",false);
    const outsider=await fixture("outsider");
    const cases=[
      {parentUserId:unlinked.parent.id,contactIdentifierId:unlinked.contact.id,selectedCenterId:unlinked.centerId},
      {parentUserId:outsider.parent.id,contactIdentifierId:outsider.contact.id,selectedCenterId:unlinked.centerId},
      {parentUserId:unlinked.parent.id,contactIdentifierId:outsider.contact.id,selectedCenterId:outsider.centerId},
    ];
    for(const input of cases) {
      await expect(reveal.reveal(ctx(),input)).rejects.toMatchObject({httpStatus:404});
    }
    expect(await auditCount(unlinked.contact.id)).toBe(0);
    expect(await auditCount(outsider.contact.id)).toBe(0);
  });

  it("denies a retired contact and a Parent whose Guardian link has ended",async()=>{
    const retired=await fixture("retired");
    await new ParentUserService(db).retireContact(ctx(),retired.contact.id);
    await expect(reveal.reveal(ctx(),{
      parentUserId:retired.parent.id,contactIdentifierId:retired.contact.id,selectedCenterId:retired.centerId,
    })).rejects.toMatchObject({httpStatus:404});
    expect(await auditCount(retired.contact.id)).toBe(0);
    const ended=await fixture("ended");
    await new GuardianRelationshipService(db).end(ctx(),ended.link!.id,{
      effectiveUntilExclusive:"2026-11-06T12:00:00.000Z",expectedVersion:1,
    });
    await expect(reveal.reveal(ctx(),{
      parentUserId:ended.parent.id,contactIdentifierId:ended.contact.id,selectedCenterId:ended.centerId,
    })).rejects.toMatchObject({httpStatus:404});
    expect(await auditCount(ended.contact.id)).toBe(0);
  });

  it("registers Reveal as an independent CENTER-only permission, without implicit Parent Directory grant",()=>{
    const def=getPermissionDefinition("identity.parent_contact.reveal");
    expect(def).toMatchObject({
      key:"identity.parent_contact.reveal",accessKind:"read",
      surfaceApplicability:"BO",allowedScopes:["CENTER"],
    });
    expect(getPermissionDefinition("identity.parent_directory.view")?.key).not.toBe(def?.key);
  });

  it("BO transport rejects missing Center, arbitrary payload, or absent Reveal grant before any D1 query",async()=>{
    const centerId=createCanonicalId<"center">();
    const parentId=createCanonicalId<"parent_user">();
    const contactId=createCanonicalId<"parent_contact_identifier">();
    const path=`identity/parents/${parentId}/contacts/${contactId}/reveal`;
    const reads:string[]=[];
    const dbNever={
      prepare(sql:string){ reads.push(sql);throw Error("DB must not be accessed"); },
      batch(){throw Error("DB must not be accessed");}
    } as unknown as D1Database;
    const access={
      authorizeSurface:async()=>{},
      authorize:(_principal:unknown,key:string)=>{
        if(key==="identity.parent_contact.reveal") return Promise.reject(Object.assign(new Error("403 Reveal not granted"),{httpStatus:403}));
        return Promise.resolve();
      }
    } as unknown as AccessService;
    const principal={userId:createCanonicalId<"access_user">()} as AccessPrincipal;
    const envStub={DB:dbNever} as Env;
    await expect(dispatchLearnerLifecycleTransport(envStub,ctx(),access,principal,{method:"GET",path}))
      .rejects.toMatchObject({httpStatus:400});
    await expect(dispatchLearnerLifecycleTransport(envStub,ctx(),access,principal,{
      method:"GET",path,resource:{centerId},body:{raw:true}
    })).rejects.toMatchObject({httpStatus:400});
    await expect(dispatchLearnerLifecycleTransport(envStub,ctx(),access,principal,{
      method:"GET",path,resource:{centerId}
    })).rejects.toMatchObject({httpStatus:403});
    expect(reads).toHaveLength(0);
  });

  it("BO endpoint requires all four explicit Center grants before revealing the value",async()=>{
    const f=await fixture("route");
    const permissions:string[]=[];
    const principal={userId:createCanonicalId<"access_user">()} as AccessPrincipal;
    const access={
      authorizeSurface:async()=>{},
      authorize:(_principal:unknown,key:string,resource:{centerId?:string})=>{
        expect(resource.centerId).toBe(f.centerId);
        permissions.push(key);
        return Promise.resolve();
      }
    } as unknown as AccessService;
    const response=await dispatchLearnerLifecycleTransport({DB:db} as Env,ctx(),access,principal,{
      method:"GET",path:`identity/parents/${f.parent.id}/contacts/${f.contact.id}/reveal`,
      resource:{centerId:f.centerId},
    });
    expect(response).toMatchObject({status:200,body:{data:{value:f.value,scopeCenterId:f.centerId}}});
    expect(permissions).toEqual([
      "student.profile.view","membership.subscription.view",
      "identity.parent_directory.view","identity.parent_contact.reveal"
    ]);
    expect(await auditCount(f.contact.id)).toBe(1);
  });
});
