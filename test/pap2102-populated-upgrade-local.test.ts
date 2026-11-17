// PAP-2102 / PAP-2029 â€” populated actual local D1 predecessor upgrade, no Staging.
import { applyD1Migrations, env } from "cloudflare:test";
import type { D1Migration } from "@cloudflare/vitest-pool-workers";
import { expect,it } from "vitest";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { createRequestContext } from "../src/app/request-context";
it("preserves populated canonical ownership and historical events through the complete Wish migration",async()=>{
 const rehearsal=env as Cloudflare.Env & {TEST_MIGRATIONS:D1Migration[];MIGRATION_REHEARSAL_DB:D1Database};
 const db=rehearsal.MIGRATION_REHEARSAL_DB;
 const index=rehearsal.TEST_MIGRATIONS.findIndex(m=>m.name==="0189_pinoria_pls_wish_atomic_economy.sql");
 expect(index).toBeGreaterThan(0);
 await applyD1Migrations(db,rehearsal.TEST_MIGRATIONS.slice(0,index));
 const at="2026-11-17T01:00:00.000Z",context=createRequestContext("development");
 const actor=(await ensureFounderBootstrap(db,context,"pap2029-upgrade@pino.invalid")).founderUserId;
 const person=createCanonicalId<"person">(),self=createCanonicalId<"pinoria_self">();
 await db.batch([db.prepare("INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)").bind(person,at,at),db.prepare("INSERT INTO pinoria_selfs(id,person_id,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)").bind(self,person,at,at)]);
 const items=[];
 for(const provenance of ["BO_MANUAL","STARTER_SET","SYSTEM"] as const){
  const item=createCanonicalId<"pinoria_item">();items.push(item);
  await db.prepare("INSERT INTO pinoria_items(id,item_key,display_name,item_type,slot,status,asset_key,asset_mime_type,asset_byte_size,asset_sha256,position_x,position_y,scale,revision,created_by_user_id,created_at,updated_at,published_at) VALUES(?,?,?,'WEARABLE','HAIR','PUBLISHED',?,'image/png',1,?,0,0,1,1,?,?,?,?)").bind(item,"upgrade-"+item,"Upgrade Item "+provenance,"pinoria/item/uploads/"+item,"a".repeat(64),actor,at,at,at).run();
  await db.prepare("INSERT INTO pinoria_self_item_ownership VALUES(?,?,'ACTIVE',1,?,?,?, ?,NULL,?)").bind(self,item,provenance,actor,"fixture",at,at).run();
  await db.prepare("INSERT INTO pinoria_self_item_ownership_events VALUES(?,?,?,1,'GRANT',?,?,?,?,?)").bind(createCanonicalId<"pinoria_self_item_event">(),self,item,provenance,actor,"fixture",context.requestId,at).run();
 }
 await db.prepare("UPDATE pinoria_self_item_ownership SET status='REVOKED',revision=2,revoked_at=?,updated_at=?,last_reason='fixture revoke' WHERE self_id=? AND item_id=?").bind(at,at,self,items[2]).run();
 await db.prepare("INSERT INTO pinoria_self_item_ownership_events VALUES(?,?,?,2,'REVOKE','SYSTEM',?,?,?,?)").bind(createCanonicalId<"pinoria_self_item_event">(),self,items[2],actor,"fixture revoke",context.requestId,at).run();
 const before=async()=>({owners:(await db.prepare("SELECT * FROM pinoria_self_item_ownership ORDER BY self_id,item_id").all()).results,events:(await db.prepare("SELECT * FROM pinoria_self_item_ownership_events ORDER BY self_id,item_id,revision").all()).results});
 const original=await before();expect(original.owners).toHaveLength(3);expect(original.events).toHaveLength(4);
 const guards=async()=> (await db.prepare("SELECT type,name FROM sqlite_master WHERE name LIKE 'pinoria_self_%' OR name LIKE 'idx_pinoria_self_item_%' ORDER BY type,name").all()).results;
 const originalGuards=await guards();
 const candidates=rehearsal.TEST_MIGRATIONS.slice(index,index+1);
 expect(candidates).toHaveLength(1);
 await applyD1Migrations(db,candidates);
 expect(await before()).toEqual(original);
 expect(await guards()).toEqual(originalGuards);
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
 // Physical integrity_check is not exposed by D1; independently verified in native SQLite populated rehearsal.
 await expect(db.prepare("DELETE FROM pinoria_self_item_ownership WHERE self_id=? AND item_id=?").bind(self,items[0]).run()).rejects.toThrow("PINORIA_SELF_ITEM_OWNERSHIP_IMMUTABLE");
 await expect(db.prepare("UPDATE pinoria_self_item_ownership_events SET reason='forged' WHERE self_id=?").bind(self).run()).rejects.toThrow("PINORIA_SELF_ITEM_EVENT_IMMUTABLE");
 await applyD1Migrations(db,candidates);
 expect(await before()).toEqual(original);
},120_000);
