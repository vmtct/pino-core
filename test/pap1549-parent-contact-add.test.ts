import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { StudentProfileService } from "../src/modules/identity/application/student-profile-service";
import { GuardianRelationshipService } from "../src/modules/identity/application/guardian-relationship-service";
import { createRequestContext } from "../src/app/request-context";
import { ParentContactCommandService } from "../src/modules/identity/application/parent-contact-command-service";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db = env.DB;
const context = () => createRequestContext("development");
const fixedClock = () => new Date("2026-11-06T12:00:00.000Z");
const parentService = new ParentUserService(db, fixedClock);
const commands = new ParentContactCommandService(db, fixedClock);
const centerId = createCanonicalId<"center">();
beforeAll(async () => {
  await db.prepare(
    "INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) " +
    "VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)"
  ).bind(centerId,"pap1549-add-"+centerId.slice(-6),"PAP1549 Contact Add","2026-11-06T00:00:00.000Z","2026-11-06T00:00:00.000Z").run();
});

async function parent(suffix: string) {
  const result = await parentService.createStandalone(context(),{
    displayName:"PAP-1549 "+suffix,
    contacts:[{identifierType:"EMAIL",value:"pap1549-initial-"+suffix+"@example.invalid",isPrimary:true}],
    initiatedForCenterId:centerId,
    idempotencyKeyHash:suffix.padEnd(64,"a"),
    requestFingerprint:suffix.padEnd(64,"b"),
  });
  const student = await new StudentProfileService(db).create(context(), {
    displayName:"PAP1549 Add Student "+suffix,birthYear:2018,birthMonth:6,birthDay:null,birthPrecision:"YEAR_MONTH",
  });
  await new GuardianRelationshipService(db).create(context(), {
    studentId:student.id,parentUserId:result.parentUserId,relationshipType:"PARENT",
    isPrimaryGuardian:true,effectiveFrom:"2026-11-06T00:00:00.000Z",
  });
  await db.prepare(
    "INSERT INTO student_center_affiliations(student_profile_id,center_id,source,source_reference,assigned_at) " +
    "VALUES(?,?,'FOUNDER_LEGACY',?,?)"
  ).bind(student.id,centerId,"PAP1549 Add fixture","2026-11-06T00:00:00.000Z").run();
  return result.parentUserId;
}
function command(parentUserId: Awaited<ReturnType<typeof parent>>, suffix: string, expectedParentVersion: number) {
  return {
    parentUserId,
    selectedCenterId:centerId,
    expectedParentVersion,
    identifierType:"EMAIL" as const,
    value:"pap1549-added-"+suffix+"@example.invalid",
    isPrimary:false,
    idempotencyKeyHash:suffix.padEnd(64,"c"),
    requestFingerprint:suffix.padEnd(64,"d"),
  };
}
async function auditCount(id: string) {
  const result = await db.prepare(
    "SELECT count(*) AS count FROM audit_events WHERE subject_type='parent_contact_identifier' AND subject_id=?"
  ).bind(id).first<{count:number}>();
  return Number(result?.count ?? 0);
}

describe("PAP-1549 / SCH-PARENTS-GUARDIANS — atomic internal Add Contact primitive", () => {
  it("commits contact, redacted audit, replay receipt and Parent version exactly once", async () => {
    const parentUserId = await parent("01");
    const input = command(parentUserId, "01", 1);
    const receipt = await commands.add(context(), input);
    expect(receipt).toMatchObject({parentUserId,parentVersion:2});
    expect((await parentService.get(parentUserId))?.version).toBe(2);
    const contact = await db.prepare(
      "SELECT normalized_value,verified_at,is_primary FROM parent_contact_identifiers WHERE id=?"
    ).bind(receipt.contactIdentifierId).first<{normalized_value:string;verified_at:string|null;is_primary:number}>();
    expect(contact).toMatchObject({normalized_value:input.value,verified_at:null,is_primary:0});
    const audit = (await db.prepare(
      "SELECT action,payload_json FROM audit_events WHERE subject_type='parent_contact_identifier' AND subject_id=?"
    ).bind(receipt.contactIdentifierId).all<{action:string;payload_json:string}>()).results;
    expect(audit).toHaveLength(1);
    expect(audit[0]?.action).toBe("identity.parent_contact_identifier_added");
    expect(JSON.stringify(audit)).not.toContain(input.value);
    const firstReceipt = await db.prepare(
      "SELECT result_json,subject_id FROM command_receipts WHERE command_scope='identity.parent_contact.add' AND idempotency_key_hash=?"
    ).bind(input.idempotencyKeyHash).first<{result_json:string;subject_id:string}>();
    expect(firstReceipt?.subject_id).toBe(receipt.contactIdentifierId);
    expect(JSON.parse(firstReceipt!.result_json)).toEqual(receipt);
    expect(await commands.add(context(),input)).toEqual(receipt);
    expect((await parentService.get(parentUserId))?.version).toBe(2);
    expect(await auditCount(receipt.contactIdentifierId)).toBe(1);
  });

  it("rejects changed replay payload, stale Parent and leaves no partial audit/receipt", async () => {
    const id = await parent("02");
    const input = command(id, "02", 1);
    const accepted = await commands.add(context(),input);
    await expect(commands.add(context(),{...input,requestFingerprint:"f".repeat(64)}))
      .rejects.toMatchObject({httpStatus:409});
    const stale = command(id,"02a",1);
    await expect(commands.add(context(),stale)).rejects.toMatchObject({httpStatus:409});
    expect((await parentService.get(id))?.version).toBe(2);
    const rows = await db.prepare(
      "SELECT count(*) AS count FROM parent_contact_identifiers WHERE normalized_value=?"
    ).bind(stale.value).first<{count:number}>();
    expect(rows?.count).toBe(0);
    const receipt = await db.prepare(
      "SELECT count(*) AS count FROM command_receipts WHERE command_scope='identity.parent_contact.add' AND idempotency_key_hash=?"
    ).bind(stale.idempotencyKeyHash).first<{count:number}>();
    expect(receipt?.count).toBe(0);
    expect(await auditCount(accepted.contactIdentifierId)).toBe(1);
  });

  it("rolls back duplicate identifier and second primary, preserving Parent version", async () => {
    const id = await parent("03");
    const first = command(id,"03",1);
    const saved = await commands.add(context(),first);
    await expect(commands.add(context(),{...command(id,"03a",2),value:first.value})).rejects.toMatchObject({httpStatus:409});
    const primary = {...command(id,"03b",2),isPrimary:true};
    await expect(commands.add(context(),primary)).rejects.toMatchObject({httpStatus:409});
    expect((await parentService.get(id))?.version).toBe(2);
    expect(await auditCount(saved.contactIdentifierId)).toBe(1);
    const receipts = await db.prepare(
      "SELECT count(*) AS count FROM command_receipts WHERE command_scope='identity.parent_contact.add' AND idempotency_key_hash IN (?,?)"
    ).bind(command(id,"03a",2).idempotencyKeyHash,primary.idempotencyKeyHash).first<{count:number}>();
    expect(receipts?.count).toBe(0);
  });
  it("rejects malformed replay inputs and never writes", async () => {
    const id = await parent("04");
    await expect(commands.add(context(),{...command(id,"04",1),idempotencyKeyHash:"bad"}))
      .rejects.toMatchObject({httpStatus:400});
    expect((await parentService.get(id))?.version).toBe(1);
  });
});
