import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
import { ParentDirectoryReadService } from "../src/modules/identity/application/parent-directory-read-service";
import { ParentDetailReadService } from "../src/modules/identity/application/parent-detail-read-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { dispatchLearnerLifecycleTransport } from "../src/transport/bo/learner-lifecycle-transport";
import type { AccessService } from "../src/modules/access-control/application/access-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";

const db = env.DB;
const context = () => createRequestContext("development");
const center = createCanonicalId<"center">();
const parentService = new ParentUserService(db, () => new Date("2026-11-06T07:00:00.000Z"));
beforeAll(async () => {
  const now="2026-11-09T00:00:00.000Z";
  await db.prepare("INSERT OR IGNORE INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)")
    .bind(center,"pap1725-"+center.slice(-6),"PAP1725 Test Center",now,now).run();
});

function createInput(id: string, contactValue: string) {
  return {
    displayName: "Standalone Parent " + id,
    contacts: [{ identifierType: "EMAIL" as const, value: contactValue, isPrimary: true }],
    initiatedForCenterId: center,
    idempotencyKeyHash: id.padEnd(64, "a"),
    requestFingerprint: id.padEnd(64, "b"),
  };
}

describe("PAP-1304 — BO standalone Parent Create", () => {
  it("atomically creates Center-affiliated unlinked Parent/contact/audit/receipt, without invented Guardian", async () => {
    const input = createInput("01", "pap1304-01@example.invalid");
    const result = await parentService.createStandalone(context(), input);
    expect(result).toMatchObject({ version: 1, directoryVisibility: "CENTER_VISIBLE" });
    expect(result.createdContactIdentifierIds).toHaveLength(1);
    expect(await db.prepare("SELECT display_name,status,version FROM parent_user_identity_view WHERE id=?").bind(result.parentUserId).first())
      .toMatchObject({ display_name: input.displayName, status: "ACTIVE", version: 1 });
    const personLink=await db.prepare("SELECT person_id,link_source FROM person_parent_user_links WHERE parent_user_id=?").bind(result.parentUserId).first<{person_id:string;link_source:string}>();
    expect(personLink).toMatchObject({link_source:"PARENT_PINORIA_PROVISIONING"});
    expect(await db.prepare("SELECT full_name FROM persons WHERE id=?").bind(personLink!.person_id).first()).toMatchObject({full_name:input.displayName});
    expect(await db.prepare("SELECT normalized_value,is_primary,verified_at FROM parent_contact_identifiers WHERE id=?")
      .bind(result.createdContactIdentifierIds[0]).first()).toMatchObject({
        normalized_value: "pap1304-01@example.invalid", is_primary: 1, verified_at: null,
      });
    expect(Number((await db.prepare("SELECT count(*) AS count FROM guardian_relationships WHERE parent_user_id=?")
      .bind(result.parentUserId).first<{count:number}>())?.count)).toBe(0);
    const affiliation=await db.prepare("SELECT center_id,status,source FROM parent_center_affiliations WHERE parent_user_id=?")
      .bind(result.parentUserId).first<{center_id:string;status:string;source:string}>();
    expect(affiliation).toMatchObject({center_id:center,status:"ACTIVE",source:"BO_STANDALONE_CREATE"});
    const directory=new ParentDirectoryReadService(db);
    const listed=await directory.directory({centerIds:[center],now:"2026-11-09T00:00:00.000Z"});
    expect(listed.items.find(row=>row.id===result.parentUserId)).toMatchObject({
      linkedStudentCount:0,centers:["PAP1725 Test Center"],
    });
    const otherCenter=createCanonicalId<"center">();
    await expect(directory.directory({centerIds:[otherCenter],now:"2026-11-09T00:00:00.000Z"}))
      .rejects.toMatchObject({code:ErrorCode.NotFound,httpStatus:404});
    const scopedDetail=await new ParentDetailReadService(db).detail({
      parentId:result.parentUserId,centerIds:[center],auditAuthorized:true,now:"2026-11-09T00:00:00.000Z",
    });
    expect(scopedDetail?.students).toEqual([]);
    expect(scopedDetail?.contacts).toHaveLength(1);
    expect(JSON.stringify(scopedDetail)).not.toContain(input.contacts[0]!.value);
    expect(await new ParentDetailReadService(db).detail({
      parentId:result.parentUserId,centerIds:[otherCenter],auditAuthorized:false,now:"2026-11-09T00:00:00.000Z",
    })).toBeNull();
    const audits = (await db.prepare("SELECT action,payload_json FROM audit_events WHERE subject_id=?")
      .bind(result.parentUserId).all<{action:string;payload_json:string}>()).results;
    expect(audits.filter(a => a.action === "identity.parent_user_created")).toHaveLength(1);
    expect(JSON.stringify(audits)).not.toContain(input.contacts[0]!.value);
    const receipt = await db.prepare("SELECT result_json FROM command_receipts WHERE command_scope='identity.parent_user.create' AND idempotency_key_hash=?")
      .bind(input.idempotencyKeyHash).first<{result_json:string}>();
    expect(JSON.parse(receipt!.result_json)).toEqual(result);
    expect(await parentService.createStandalone(context(), input)).toEqual(result);
  });

  it("fails closed for duplicate contacts and altered idempotency request", async () => {
    const first = createInput("02", "pap1304-02@example.invalid");
    const created = await parentService.createStandalone(context(), first);
    await expect(parentService.createStandalone(context(), { ...first, requestFingerprint: "f".repeat(64) }))
      .rejects.toMatchObject({ httpStatus: 409 });
    await expect(parentService.createStandalone(context(), createInput("03", "pap1304-02@example.invalid")))
      .rejects.toMatchObject({ httpStatus: 409 });
    expect(await parentService.get(created.parentUserId)).toMatchObject({ status: "ACTIVE", version: 1 });
  });

  it("requires explicitly selected authorized Center; rejects spoofed fields before D1 write", async () => {
    const actor = { userId: createCanonicalId<"access_user">() } as AccessPrincipal;
    const grants: Array<{key:string;center?:string}> = [];
    const allow = {
      authorizeSurface: () => Promise.resolve(),
      authorize: (_principal:unknown, key:string, resource:{centerId?:string}) => {
        grants.push({key,...(resource.centerId?{center:resource.centerId}:{})}); return Promise.resolve();
      },
    } as unknown as AccessService;
    const deny = {
      authorizeSurface: () => Promise.resolve(),
      authorize: () => Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"denied",category:"forbidden",httpStatus:403})),
    } as unknown as AccessService;
    const body = { displayName:"Parent via BO", contacts:[{identifierType:"EMAIL",value:"pap1304-bo@example.invalid",isPrimary:true}] };
    const input = { method:"POST",path:"identity/parents",resource:{centerId:center},idempotencyKey:"pap1304-bo",body };
    await expect(dispatchLearnerLifecycleTransport(env,context(),deny,actor,input))
      .rejects.toMatchObject({ httpStatus: 403 });
    await expect(dispatchLearnerLifecycleTransport(env,context(),allow,actor,{method:input.method,path:input.path,idempotencyKey:input.idempotencyKey,body:input.body}))
      .rejects.toMatchObject({ httpStatus: 400 });
    await expect(dispatchLearnerLifecycleTransport(env,context(),allow,actor,{...input,body:{...body,centerId:center}}))
      .rejects.toMatchObject({ httpStatus: 400 });
    const created = await dispatchLearnerLifecycleTransport(env,context(),allow,actor,input);
    expect(created?.status).toBe(201);
    expect(grants).toContainEqual({key:"identity.parent.create",center});
    const result = (created?.body as {data:{parentUserId:string;directoryVisibility:string}}).data;
    expect(result.directoryVisibility).toBe("CENTER_VISIBLE");
    expect((await dispatchLearnerLifecycleTransport(env,context(),allow,actor,input))?.body).toEqual(created?.body);
    await expect(dispatchLearnerLifecycleTransport(env,context(),allow,actor,{
      ...input,resource:{centerId:createCanonicalId<"center">()},
    })).rejects.toMatchObject({httpStatus:409});
  });
});
