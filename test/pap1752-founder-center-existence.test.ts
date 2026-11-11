// PAP-1752 — Unknown Center UUID Error Mapping / Epic PAP-1384 SCH-PARENTS-GUARDIANS.
// A globally entitled Founder must never receive a false scope receipt for a missing Center.
import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import {ParentDirectoryReadService} from "../src/modules/identity/application/parent-directory-read-service";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {ErrorCode} from "../src/platform/errors/error-codes";

describe("PAP-1752 bounded selected Center validity",()=>{
  it("rejects an unknown but syntactically valid UUIDv7 Center with bounded 404, not 200 empty",async()=>{
    const selectedCenter=createCanonicalId<"center">();
    const directory=new ParentDirectoryReadService(env.DB);
    await expect(directory.directory({centerIds:[selectedCenter],limit:100,offset:0}))
      .rejects.toMatchObject({code:ErrorCode.NotFound,httpStatus:404});
  });

  it("still permits an existing active Center with zero Parents as an empty result",async()=>{
    const centerId=createCanonicalId<"center">();
    const now="2026-11-11T06:00:00.000Z";
    await env.DB.prepare(
      "INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)"
    ).bind(centerId,"pap1752-empty-"+centerId.slice(-8),"PAP1752 Empty Center",now,now).run();
    const page=await new ParentDirectoryReadService(env.DB).directory({centerIds:[centerId],limit:100,offset:0,now});
    expect(page).toMatchObject({total:0,items:[]});
  });
});
