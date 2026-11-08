import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { GuardianRelationshipService } from "../src/modules/identity/application/guardian-relationship-service";
import { createRequestContext } from "../src/app/request-context";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { ParentContactCommandService } from "../src/modules/identity/application/parent-contact-command-service";
import { ParentContactRetireCommandService } from "../src/modules/identity/application/parent-contact-retire-command-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const context = () => createRequestContext("development");
const clock = () => new Date("2026-11-06T13:00:00.000Z");
const parents = new ParentUserService(db,clock);
const adds = new ParentContactCommandService(db,clock);
const retires = new ParentContactRetireCommandService(db,clock);
const center = createCanonicalId<"center">();
beforeAll(async () => {
  await db.prepare(
    "INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) " +
    "VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)"
  ).bind(center,"pap1549-retire-"+center.slice(-6),"PAP1549 Contact Retire","2026-11-06T00:00:00.000Z","2026-11-06T00:00:00.000Z").run();
});

async function parent(suffix:string){
  const result = await parents.createStandalone(context(),{
    displayName:"PAP-1549 Retire "+suffix,
    contacts:[{identifierType:"EMAIL",value:"pap1549-retire-main-"+suffix+"@example.invalid",isPrimary:true}],
    initiatedForCenterId:center,
    idempotencyKeyHash:suffix.padEnd(64,"1"),
    requestFingerprint:suffix.padEnd(64,"2"),
  });
  const student = await new StudentProfileService(db).create(context(),{
    displayName:"PAP1549 Retire Student "+suffix,
    birthYear:2018,birthMonth:6,birthDay:null,birthPrecision:"YEAR_MONTH",
  });
  await new GuardianRelationshipService(db).create(context(),{
    studentId:student.id,parentUserId:result.parentUserId,relationshipType:"PARENT",
    isPrimaryGuardian:true,effectiveFrom:"2026-11-06T00:00:00.000Z",
  });
  await db.prepare(
    "INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) " +
    "VALUES(?,?,'FOUNDER_LEGACY',?,?)"
  ).bind(student.id,center,"PAP1549 Retire fixture","2026-11-06T00:00:00.000Z").run();
  return result;
}
async function alternative(parentUserId: Awaited<ReturnType<typeof parent>>["parentUserId"],suffix:string){
  const result=await adds.add(context(),{
    parentUserId,selectedCenterId:center,expectedParentVersion:1,
    identifierType:"EMAIL",value:"pap1549-retire-alt-"+suffix+"@example.invalid",isPrimary:false,
    idempotencyKeyHash:suffix.padEnd(64,"3"),requestFingerprint:suffix.padEnd(64,"4"),
  });
  return result.contactIdentifierId;
}
function command(parentUserId:Awaited<ReturnType<typeof parent>>["parentUserId"],contactIdentifierId: Awaited<ReturnType<typeof alternative>>,suffix:string,version:number) {
  return {
    parentUserId,selectedCenterId:center,contactIdentifierId,expectedParentVersion:version,
    idempotencyKeyHash:suffix.padEnd(64,"5"),requestFingerprint:suffix.padEnd(64,"6")
  };
}
async function markVerified(contactIdentifierId:string) {
  await db.prepare("UPDATE parent_contact_identifiers SET verified_at=? WHERE id=? AND retired_at IS NULL")
    .bind("2026-11-06T13:00:00.000Z",contactIdentifierId).run();
}
async function auditCount(id:string) {
  const row=await db.prepare("SELECT count(*) AS count FROM audit_events WHERE subject_id=? AND action='identity.parent_contact_identifier_retired'")
    .bind(id).first<{count:number}>();
  return row?.count??0;
}

describe("PAP-1549 / SCH-PARENTS-GUARDIANS — safe internal Retire Contact",()=>{
  it("retires only with verified alternative, versions once, cancels pending OTP, redacts audit and replays",async()=>{
    const p=await parent("01");
    const alt=await alternative(p.parentUserId,"01");
    await markVerified(alt);
    const challengeId=createCanonicalId<"parent_auth_challenge">();
    await db.prepare(
      "INSERT INTO parent_auth_challenges("+
      "id,parent_user_id,parent_contact_identifier_id,otp_verifier,otp_salt,verifier_algorithm,verifier_iterations,"+
      "attempt_count,max_attempts,issued_at,expires_at,created_at,version) "+
      "VALUES(?,?,? ,?,?,'PBKDF2-HMAC-SHA-256',210000,0,5,?,?,?,1)"
    ).bind(challengeId,p.parentUserId,p.createdContactIdentifierIds[0],"A".repeat(43),"B".repeat(22),
      "2026-11-06T13:00:00.000Z","2026-11-06T13:15:00.000Z","2026-11-06T13:00:00.000Z").run();
    // OTP login already completed through the retiring contact: its session must be revoked.
    const consumedChallengeId=createCanonicalId<"parent_auth_challenge">();
    await db.prepare(
      "INSERT INTO parent_auth_challenges("+
      "id,parent_user_id,parent_contact_identifier_id,otp_verifier,otp_salt,verifier_algorithm,verifier_iterations,"+
      "attempt_count,max_attempts,issued_at,expires_at,consumed_at,created_at,version) "+
      "VALUES(?,?,? ,?,?,'PBKDF2-HMAC-SHA-256',210000,0,5,?,?,?,?,1)"
    ).bind(consumedChallengeId,p.parentUserId,p.createdContactIdentifierIds[0],"C".repeat(43),"D".repeat(22),
      "2026-11-06T13:00:00.000Z","2026-11-06T13:15:00.000Z",
      "2026-11-06T13:00:00.000Z","2026-11-06T13:00:00.000Z").run();
    const sessionId=createCanonicalId<"parent_auth_session">();
    await db.prepare(
      "INSERT INTO parent_auth_sessions(id,parent_user_id,auth_method,source_auth_challenge_id,"+
      "token_hash,issued_at,expires_at,created_at,version) VALUES(?,?,'OTP',?,?,?,?,?,1)"
    ).bind(sessionId,p.parentUserId,consumedChallengeId,"e".repeat(64),
      "2026-11-06T13:00:00.000Z","2026-11-06T14:00:00.000Z",
      "2026-11-06T13:00:00.000Z").run();
    const input=command(p.parentUserId,p.createdContactIdentifierIds[0]!,"01",2);
    const r=await retires.retire(context(),input);
    expect(r).toEqual({parentUserId:p.parentUserId,selectedCenterId:center,contactIdentifierId:p.createdContactIdentifierIds[0],parentVersion:3,retiredAt:clock().toISOString()});
    expect((await parents.get(p.parentUserId))?.version).toBe(3);
    const c=await db.prepare("SELECT retired_at,is_primary FROM parent_contact_identifiers WHERE id=?")
      .bind(r.contactIdentifierId).first<{retired_at:string|null;is_primary:number}>();
    expect(c).toMatchObject({retired_at:r.retiredAt,is_primary:0});
    const challenge=await db.prepare("SELECT cancelled_at,cancellation_reason,version FROM parent_auth_challenges WHERE id=?")
      .bind(challengeId).first<{cancelled_at:string|null;cancellation_reason:string|null;version:number}>();
    expect(challenge).toMatchObject({cancelled_at:r.retiredAt,cancellation_reason:"CONTACT_RETIRED",version:2});
    const session=await db.prepare("SELECT revoked_at,revocation_reason,version FROM parent_auth_sessions WHERE id=?")
      .bind(sessionId).first<{revoked_at:string|null;revocation_reason:string|null;version:number}>();
    expect(session).toMatchObject({revoked_at:r.retiredAt,revocation_reason:"CONTACT_RETIRED",version:2});
    expect(await auditCount(r.contactIdentifierId)).toBe(1);
    const audit=(await db.prepare(
      "SELECT payload_json FROM audit_events WHERE subject_id=? AND action='identity.parent_contact_identifier_retired'"
    ).bind(r.contactIdentifierId).all<{payload_json:string}>()).results;
    expect(JSON.stringify(audit)).not.toContain("pap1549-retire");
    expect(await retires.retire(context(),input)).toEqual(r);
    expect((await parents.get(p.parentUserId))?.version).toBe(3);
    expect(await auditCount(r.contactIdentifierId)).toBe(1);
    await expect(retires.retire(context(),{...input,requestFingerprint:"f".repeat(64)}))
      .rejects.toMatchObject({httpStatus:409});
  });

  it("denies last contact and unverified alternative with no audit, receipt or version change",async()=>{
    const p=await parent("02");
    const id=p.createdContactIdentifierIds[0]!;
    const early=command(p.parentUserId,id,"02",1);
    await expect(retires.retire(context(),early)).rejects.toMatchObject({httpStatus:409});
    await alternative(p.parentUserId,"02");
    const stillUnverified=command(p.parentUserId,id,"02a",2);
    await expect(retires.retire(context(),stillUnverified)).rejects.toMatchObject({httpStatus:409});
    expect((await parents.get(p.parentUserId))?.version).toBe(2);
    expect(await auditCount(id)).toBe(0);
    expect((await db.prepare("SELECT retired_at FROM parent_contact_identifiers WHERE id=?")
      .bind(id).first<{retired_at:string|null}>())?.retired_at).toBeNull();
    const receipts=await db.prepare(
      "SELECT count(*) AS count FROM command_receipts WHERE command_scope='identity.parent_contact.retire' "+
      "AND idempotency_key_hash IN (?,?)"
    ).bind(early.idempotencyKeyHash,stillUnverified.idempotencyKeyHash).first<{count:number}>();
    expect(receipts?.count).toBe(0);
  });

  it("fails closed on another Parent contact, stale version, and new command on already retired",async()=>{
    const p=await parent("03"), other=await parent("04");
    const alt=await alternative(p.parentUserId,"03");
    await markVerified(alt);
    const main=p.createdContactIdentifierIds[0]!;
    await expect(retires.retire(context(),command(other.parentUserId,main,"04",1)))
      .rejects.toMatchObject({httpStatus:404});
    await expect(retires.retire(context(),command(p.parentUserId,main,"03",1)))
      .rejects.toMatchObject({httpStatus:409});
    const accepted=await retires.retire(context(),command(p.parentUserId,main,"03a",2));
    expect(accepted.parentVersion).toBe(3);
    await expect(retires.retire(context(),command(p.parentUserId,main,"03b",3)))
      .rejects.toMatchObject({httpStatus:409});
    expect((await parents.get(p.parentUserId))?.version).toBe(3);
    expect(await auditCount(main)).toBe(1);
  });
});
