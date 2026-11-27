/** PAP-2403 / HO-MISSION-CRUD — actual numbered D1 migration, isolated Workers bindings only. */
import {applyD1Migrations,env} from "cloudflare:test";
import type {D1Migration} from "@cloudflare/vitest-pool-workers";
import {expect,it} from "vitest";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createRequestContext} from "../src/app/request-context";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";

it("MIG0212 preserves populated predecessor and fresh-chain schema",async()=>{
 const e=env as Cloudflare.Env&{TEST_MIGRATIONS:D1Migration[];MIGRATION_REHEARSAL_DB:D1Database};
 const db=e.MIGRATION_REHEARSAL_DB;
 const index=e.TEST_MIGRATIONS.findIndex(m=>m.name==="0212_learning_mission_category_metadata.sql");
 expect(index).toBeGreaterThan(0);
 expect(e.TEST_MIGRATIONS[index-1]?.name).toBe("0211_piner_post_editorial_lifecycle.sql");
 await applyD1Migrations(db,e.TEST_MIGRATIONS.slice(0,index));
 const boot=await ensureFounderBootstrap(db,createRequestContext("development"),"qa-pap2394-migration@pino.invalid");
 const actor=boot.founderUserId,id=createCanonicalId<"learning_mission">(),at="2026-11-27T00:00:00.000Z";
 await db.prepare("INSERT INTO learning_missions(id,code,name,level,status,reconciliation_status,pls_value,created_at,updated_at,created_by_user_id,updated_by_user_id) VALUES(?,?,?,2,'ACTIVE','READY',30,?,?,?,?)").bind(id,"QA-MIG0212","Historical Mission",at,at,actor,actor).run();
 const read=()=>db.prepare("SELECT * FROM learning_missions WHERE id=?").bind(id).first<Record<string,unknown>>();
 const before=await read();expect(before).not.toBeNull();
 await applyD1Migrations(db,e.TEST_MIGRATIONS.slice(index,index+1));
 expect(await read()).toEqual({...before,category:null,supplemental_url:null});
 await db.prepare("UPDATE learning_missions SET category='Staff Training',supplemental_url='https://example.test/guide' WHERE id=?").bind(id).run();
 expect(await read()).toEqual({...before,category:"Staff Training",supplemental_url:"https://example.test/guide"});
 await expect(db.prepare("UPDATE learning_missions SET category=NULL WHERE id=?").bind(id).run()).rejects.toThrow();
 await expect(db.prepare("UPDATE learning_missions SET supplemental_url='ftp://example.test/guide' WHERE id=?").bind(id).run()).rejects.toThrow();
 await db.prepare("UPDATE learning_missions SET supplemental_url=NULL WHERE id=?").bind(id).run();
 expect(await read()).toEqual({...before,category:"Staff Training",supplemental_url:null});
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
 const after=await read();await applyD1Migrations(db,e.TEST_MIGRATIONS.slice(index,index+1));expect(await read()).toEqual(after);
 const fresh=(await e.DB.prepare("PRAGMA table_info(learning_missions)").all<{name:string}>()).results.map(row=>row.name);
 expect(fresh).toContain("category");expect(fresh).toContain("supplemental_url");
},120_000);
