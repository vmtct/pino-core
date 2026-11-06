import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { GuardianRelationshipService } from "../src/modules/identity/application/guardian-relationship-service";
import { ParentContactCommandService } from "../src/modules/identity/application/parent-contact-command-service";
import { ParentContactRetireCommandService } from "../src/modules/identity/application/parent-contact-retire-command-service";
import { createCanonicalId, parseCanonicalId } from "../src/platform/ids/canonical-id";

const db=env.DB;
const context=()=>createRequestContext("development");
const clock=()=>new Date("2026-11-06T13:00:00.000Z");
const at="2026-11-06T00:00:00.000Z";

async function fixture(suffix:string) {
  const centerId=createCanonicalId<"center">();
  await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) "+
    "VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(centerId,"pap1549-race-"+suffix+"-"+centerId.slice(-5),"PAP1549 Race "+suffix,at,at).run();
  const parent=await new ParentUserService(db,clock).create(context(),{
    displayName:"PAP1549 Transaction Guard "+suffix,
    contacts:[
      {identifierType:"EMAIL",value:"pap1549-race-primary-"+suffix+"@example.invalid",isPrimary:true},
      {identifierType:"EMAIL",value:"pap1549-race-alt-"+suffix+"@example.invalid",isPrimary:false,verified:true},
    ],
  });
  const student=await new StudentProfileService(db).create(context(),{
    displayName:"PAP1549 Race Student "+suffix,birthYear:2018,
    birthMonth:6,birthDay:null,birthPrecision:"YEAR_MONTH",
  });
  const link=await new GuardianRelationshipService(db).create(context(),{
    studentId:student.id,parentUserId:parent.id,relationshipType:"PARENT",
    isPrimaryGuardian:true,effectiveFrom:at,
  });
  await db.prepare(
    "INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) "+
    "VALUES(?,?,'FOUNDER_LEGACY',?,?)"
  ).bind(student.id,centerId,"PAP-1549-atomic-race-fixture",at).run();
  return {centerId,parent,link};
}

/** Simulate a legitimate Guardian removal after read-only preflight but before
 * D1.batch, without modifying the Contacts writer or weakening D1 semantics.
 */
function raceOnBatch(linkId: Awaited<ReturnType<typeof fixture>>["link"]["id"]): D1Database {
  let triggered=false;
  return {
    prepare: db.prepare.bind(db),
    batch: async statements => {
      if (!triggered) {
        triggered=true;
        await new GuardianRelationshipService(db).end(context(),linkId,{
          expectedVersion:1,effectiveUntilExclusive:"2026-11-06T12:00:00.000Z",
        });
      }
      return db.batch(statements);
    },
  } as D1Database;
}
async function noContactWrite(keyHash:string, action:string, parentUserId:string) {
  const receipts=await db.prepare("SELECT count(*) AS n FROM command_receipts WHERE idempotency_key_hash=?")
    .bind(keyHash).first<{n:number}>();
  expect(receipts?.n).toBe(0);
  const audits=await db.prepare(
    "SELECT count(*) AS n FROM audit_events WHERE subject_id=? AND action=?"
  ).bind(parentUserId,action).first<{n:number}>();
  expect(audits?.n).toBe(0);
}

describe("PAP-1549 / SCH-PARENTS-GUARDIANS — Center guard is atomic at write-time",()=>{
  it("Add aborts after Guardian unlink races its preflight, with no contact, version or receipt",async()=>{
    const {centerId,parent,link}=await fixture("01");
    const service=new ParentContactCommandService(raceOnBatch(link.id),clock);
    const keyHash="7".repeat(64);
    const raw="pap1549-race-new-01@example.invalid";
    await expect(service.add(context(),{
      parentUserId:parent.id,selectedCenterId:centerId,expectedParentVersion:1,
      identifierType:"EMAIL",value:raw,isPrimary:false,
      idempotencyKeyHash:keyHash,requestFingerprint:"8".repeat(64),
    })).rejects.toMatchObject({httpStatus:409});
    expect((await new ParentUserService(db).get(parent.id))?.version).toBe(1);
    const row=await db.prepare("SELECT count(*) AS n FROM parent_contact_identifiers WHERE normalized_value=?")
      .bind(raw).first<{n:number}>();
    expect(row?.n).toBe(0);
    await noContactWrite(keyHash,"identity.parent_contact_identifier_added",parent.id);
  });

  it("Retire aborts if Guardian link ends before D1 receipt guard; no OTP/contact changes",async()=>{
    const {centerId,parent,link}=await fixture("02");
    const contact=await db.prepare(
      "SELECT id FROM parent_contact_identifiers WHERE parent_user_id=? AND is_primary=1"
    ).bind(parent.id).first<{id:string}>();
    expect(contact?.id).toBeDefined();
    const service=new ParentContactRetireCommandService(raceOnBatch(link.id),clock);
    const keyHash="9".repeat(64);
    await expect(service.retire(context(),{
      parentUserId:parent.id,selectedCenterId:centerId,
      contactIdentifierId:parseCanonicalId<"parent_contact_identifier">(contact!.id),
      expectedParentVersion:1,idempotencyKeyHash:keyHash,
      requestFingerprint:"a".repeat(64),
    })).rejects.toMatchObject({httpStatus:409});
    expect((await new ParentUserService(db).get(parent.id))?.version).toBe(1);
    expect((await db.prepare("SELECT retired_at FROM parent_contact_identifiers WHERE id=?")
      .bind(contact!.id).first<{retired_at:string|null}>())?.retired_at).toBeNull();
    await noContactWrite(keyHash,"identity.parent_contact_identifier_retired",contact!.id);
  });
});
