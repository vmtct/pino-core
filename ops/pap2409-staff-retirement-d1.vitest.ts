import { applyD1Migrations, env } from "cloudflare:test";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import { expect, it } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

it("PAP-2422 isolated D1 preserves existing role rows and unrelated triggers",async()=>{
  const e=env as Cloudflare.Env & {STAFF_RETIREMENT_DRAFT:D1Migration};
  const db=e.DB,at="2026-11-27T00:00:00.000Z";
  const insert=(id:string,key:string,type:string)=>db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,?,'active',?,?)").bind(id,key,key,type,at,at).run();
  const founder=createCanonicalId<"access_role">(),manager=createCanonicalId<"access_role">();
  await insert(founder,"founder","system");
  await insert(manager,"pap2409-manager","custom");
  const rows=()=>db.prepare("SELECT * FROM access_roles ORDER BY id").all();
  const before=(await rows()).results;
  const unrelated=(await db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND name NOT LIKE 'access_staff_foundation_%' ORDER BY name").all()).results;
  await applyD1Migrations(db,[e.STAFF_RETIREMENT_DRAFT]);
  expect((await rows()).results).toEqual(before);
  expect((await db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND name NOT LIKE 'access_staff_custom_identity_%' ORDER BY name").all()).results).toEqual(unrelated);
  const staff=createCanonicalId<"access_role">();
  await expect(insert(staff,"staff","system")).rejects.toThrow("STAFF_CUSTOM_IDENTITY_REQUIRED");
  await insert(staff,"staff","custom");
  expect(await db.prepare("SELECT role_type,status FROM access_roles WHERE id=?").bind(staff).first()).toEqual({role_type:"custom",status:"active"});
  expect(await db.prepare("SELECT COUNT(*) n FROM access_role_permissions WHERE role_id=?").bind(staff).first()).toEqual({n:0});
  expect(await db.prepare("SELECT COUNT(*) n FROM access_role_assignments WHERE role_id=?").bind(staff).first()).toEqual({n:0});
  await expect(db.prepare("UPDATE access_roles SET status='archived' WHERE id=?").bind(founder).run()).rejects.toThrow("founder role is protected");
  expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
},120000);
