import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { ParentUserService } from "../src/modules/identity/application/parent-user-service";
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
  it("atomically creates unlinked Parent/contact/audit/receipt, with no invented Center relationship", async () => {
    const input = createInput("01", "pap1304-01@example.invalid");
    const result = await parentService.createStandalone(context(), input);
    expect(result).toMatchObject({ version: 1, directoryVisibility: "UNLINKED_NOT_LISTED" });
    expect(result.createdContactIdentifierIds).toHaveLength(1);
    expect(await db.prepare("SELECT display_name,status,version FROM parent_users WHERE id=?").bind(result.parentUserId).first())
      .toMatchObject({ display_name: input.displayName, status: "ACTIVE", version: 1 });
    expect(await db.prepare("SELECT normalized_value,is_primary,verified_at FROM parent_contact_identifiers WHERE id=?")
      .bind(result.createdContactIdentifierIds[0]).first()).toMatchObject({
        normalized_value: "pap1304-01@example.invalid", is_primary: 1, verified_at: null,
      });
    expect(Number((await db.prepare("SELECT count(*) AS count FROM guardian_relationships WHERE parent_user_id=?")
      .bind(result.parentUserId).first<{count:number}>())?.count)).toBe(0);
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
    expect(result.directoryVisibility).toBe("UNLINKED_NOT_LISTED");
    expect((await dispatchLearnerLifecycleTransport(env,context(),allow,actor,input))?.body).toEqual(created?.body);
    await expect(dispatchLearnerLifecycleTransport(env,context(),allow,actor,{
      ...input,resource:{centerId:createCanonicalId<"center">()},
    })).rejects.toMatchObject({httpStatus:409});
  });
});
