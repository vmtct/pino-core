// PAP-1406 / PAP-220 — authenticated BO Center queue must never leak across Centers.
import { describe, expect, it } from "vitest";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { StaffCenterRegistrationQueueReader } from "../src/app/staff-registration-center-queue-reader";

const centerA = createCanonicalId<"center">();
const centerB = createCanonicalId<"center">();
const requestId = createCanonicalId<"workforce_staff_center_registration_request">();
const principal = {userId:createCanonicalId<"access_user">()} as AccessPrincipal;

function setup({
  grant = true,
  global = false,
  rows = [{ id: requestId, center_id: centerA, display_label: "Synthetic Staff", submitted_at: "2026-11-05T00:00:00.000Z", version: 1 }],
}: {
  grant?: boolean; global?: boolean;
  rows?: Array<{ id: string; center_id: string; display_label: string; submitted_at: string; version: number }>;
} = {}) {
  const statements: Array<{sql:string;params:unknown[]}> = [];
  let authorizations = 0;
  const db = {
    prepare(sql: string) {
      return {bind(...params: unknown[]) {
        statements.push({sql, params});
        return {all: () => Promise.resolve({results:rows})};
      }};
    },
  } as unknown as D1Database;
  const access = {
    getAuthorizedBoFeatureCenterScope: () => {
      authorizations++;
      if (!grant) return Promise.reject(new DomainError({
        code:ErrorCode.AccessPermissionDenied,category:"forbidden",
        message:"Denied",httpStatus:403,
      }));
      return Promise.resolve({global,centerIds:[centerA]});
    },
  };
  return {reader: new StaffCenterRegistrationQueueReader(db,access),statements,authCalls:()=>authorizations};
}

describe("PAP-1406 BO Staff Center registration queue",()=>{
  it("denies missing BO/feature permission BEFORE D1 access", async()=>{
    const {reader,statements,authCalls}=setup({grant:false});
    await expect(reader.listPending(principal,centerA)).rejects.toMatchObject({httpStatus:403});
    expect(authCalls()).toBe(1);
    expect(statements).toHaveLength(0);
  });
  it("denies another Center even when client selects it", async()=>{
    const {reader,statements}=setup();
    await expect(reader.listPending(principal,centerB)).rejects.toMatchObject({httpStatus:403});
    expect(statements).toHaveLength(0);
  });
  it("binds Center plus bounded limit and omits PII", async()=>{
    const {reader,statements}=setup();
    const result=await reader.listPending(principal,centerA,20);
    expect(result).toEqual([{id:requestId,centerId:centerA,displayLabel:"Synthetic Staff",submittedAt:"2026-11-05T00:00:00.000Z",version:1}]);
    expect(statements).toHaveLength(1);
    expect(statements[0]!.sql).toContain("WHERE center_id=? AND status='PENDING'");
    expect(statements[0]!.params).toEqual([centerA,20]);
    expect(JSON.stringify(result)).not.toMatch(/bank|government|password|accessUser|cccd/i);
  });
  it("rejects invalid Center and large limits without querying", async()=>{
    const {reader,statements}=setup();
    await expect(reader.listPending(principal,"bogus")).rejects.toMatchObject({httpStatus:400});
    await expect(reader.listPending(principal,centerA,101)).rejects.toMatchObject({httpStatus:400});
    expect(statements).toHaveLength(0);
  });
  it("allows GLOBAL BO permission only with an explicit Center filter", async()=>{
    const {reader,statements}=setup({global:true,rows:[]});
    await expect(reader.listPending(principal,centerB)).resolves.toEqual([]);
    expect(statements[0]!.params).toEqual([centerB,50]);
  });
});
