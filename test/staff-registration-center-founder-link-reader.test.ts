// PAP-1406 / PAP-220 — Founder-only, read-only Center link state for future HO.
import { describe, expect, it } from "vitest";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import {
  digestCenterRegistrationToken,
  deriveCenterRegistrationToken,
  importCenterRegistrationSigningKey,
} from "../src/app/staff-registration-center-contract";
import { StaffCenterRegistrationFounderLinkReader } from "../src/app/staff-registration-center-founder-link-reader";

const secret = btoa(String.fromCharCode(...new Uint8Array(32).fill(43)))
  .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
const principal = {userId:createCanonicalId<"access_user">()} as AccessPrincipal;
const centerId = createCanonicalId<"center">();
type Row = {token_sha256:string;enabled:number;version:number;updated_at:string};
const timestamp="2026-11-05T00:00:00.000Z";

function setup({row=null,founder=true,centerExists=true}:{row?:Row|null;founder?:boolean;centerExists?:boolean}={}) {
  const queries: Array<{sql:string;bound:unknown[]}> = [];
  const db = {
    prepare(sql:string) {
      return {bind(...bound:unknown[]) {
        queries.push({sql,bound});
        return {first: () => Promise.resolve(
          sql.includes("FROM centers") ? (centerExists ? {id:centerId} : null) : row
        )};
      }};
    },
  } as unknown as D1Database;
  let authorizeCount=0;
  const access = {
    authorizeFounderHo: () => {
      authorizeCount++;
      return founder ? Promise.resolve() : Promise.reject(new DomainError({
        code:ErrorCode.AccessPermissionDenied,category:"forbidden",
        message:"Founder only",httpStatus:403,
      }));
    },
  };
  const reader = new StaffCenterRegistrationFounderLinkReader(db,access,secret);
  return {reader,queries,authorizeCalls:()=>authorizeCount};
}
async function persisted({enabled=1,version=2}:{enabled?:number;version?:number}={}): Promise<Row> {
  const key=await importCenterRegistrationSigningKey(secret);
  const bearer=await deriveCenterRegistrationToken(centerId,key);
  return {
    token_sha256:await digestCenterRegistrationToken(bearer),
    enabled,version,updated_at:timestamp,
  };
}

describe("PAP-1406 Founder Center registration link read",()=>{
  it("only Founder can read, before any Center or signing-key access",async()=>{
    const {reader,queries,authorizeCalls}=setup({founder:false});
    await expect(reader.get(principal,centerId)).rejects.toMatchObject({httpStatus:403});
    expect(authorizeCalls()).toBe(1);
    expect(queries).toHaveLength(0);
  });

  it("rejects malformed Center and missing real Center after Founder check",async()=>{
    const one=setup();
    await expect(one.reader.get(principal,"fake-center")).rejects.toMatchObject({httpStatus:400});
    expect(one.queries).toHaveLength(0);
    const other=setup({centerExists:false});
    await expect(other.reader.get(principal,centerId)).rejects.toMatchObject({httpStatus:404});
    expect(other.queries).toHaveLength(1);
  });

  it("derives stable copyable token for uninitialized Center, always OFF",async()=>{
    const {reader,queries}=setup();
    const first=await reader.get(principal,centerId);
    const second=await reader.get(principal,centerId);
    expect(first).toEqual(second);
    expect(first).toMatchObject({centerId,enabled:false,version:0,updatedAt:null});
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(first.token).not.toContain(centerId);
    expect(queries).toHaveLength(4);
    expect(queries[0]!.sql).toContain("FROM centers");
    expect(queries[1]!.sql).toContain("workforce_staff_center_registration_links");
    expect(JSON.stringify(queries)).not.toContain(first.token);
  });

  it("returns persisted enabled/version state after digest check",async()=>{
    const row=await persisted();
    const {reader,queries}=setup({row});
    const result=await reader.get(principal,centerId);
    expect(result).toMatchObject({centerId,enabled:true,version:2,updatedAt:timestamp});
    expect(await digestCenterRegistrationToken(result.token)).toBe(row.token_sha256);
    expect(queries.map(q=>q.bound)).toEqual([[centerId],[centerId]]);
  });

  it("renders initialized DISABLED link without enabling new intake",async()=>{
    const row=await persisted({enabled:0,version:3});
    const {reader}=setup({row});
    await expect(reader.get(principal,centerId)).resolves.toMatchObject({enabled:false,version:3});
  });

  it("fails closed on key rotation/digest mismatch or corrupt persisted state",async()=>{
    const original=await persisted();
    for(const invalid of [
      {...original,token_sha256:"a".repeat(64)},
      {...original,enabled:2},
      {...original,enabled:-1},
      {...original,version:0},
      {...original,version:1.5},
      {...original,updated_at:""},
    ]) {
      const {reader}=setup({row:invalid});
      await expect(reader.get(principal,centerId)).rejects.toMatchObject({httpStatus:409});
    }
  });
});
