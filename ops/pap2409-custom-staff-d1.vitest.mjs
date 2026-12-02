/** PAP-2409 / PAP-2512: genuine local Workers D1 migration and native role service rehearsal. */
import {applyD1Migrations,env} from "cloudflare:test";
import {expect,it} from "vitest";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";

const development=()=>createRequestContext("development");
const native=actor=>({...createRequestContext("staging"),actor:{actorType:"user",actorId:actor.userId,subject:actor.externalSubject}});
const snapshot=async db=>({
 roles:(await db.prepare("SELECT * FROM access_roles ORDER BY id").all()).results,
 permissions:(await db.prepare("SELECT * FROM access_role_permissions ORDER BY role_id,permission_id").all()).results,
 assignments:(await db.prepare("SELECT * FROM access_role_assignments ORDER BY id").all()).results,
 users:(await db.prepare("SELECT * FROM access_users ORDER BY id").all()).results,
 audits:(await db.prepare("SELECT * FROM audit_events ORDER BY id").all()).results
});
const staffCount=async db=>(await db.prepare("SELECT COUNT(*) n FROM access_roles WHERE lower(trim(role_key))='staff'").first()).n;
it("D1 successor preserves populated predecessor, admits only empty native custom identity, and preserves Founder",async()=>{
 const db=env.DB,service=new AccessService(db),boot=await ensureFounderBootstrap(db,development(),"pap2409-d1-local@pino.invalid");
 const founder={userId:boot.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"pap2409-local-founder",email:boot.normalizedEmail};
 await service.createRole(development(),founder,{roleKey:"pap2409-unrelated",displayName:"Unrelated role",permissionKeys:["student.profile.view"]});
 const input={roleKey:"staff",displayName:"Staff",description:null,permissionKeys:[]};
 const call=()=>service.createNativeHoCustomRole(native(founder),founder,input,"pap2409-native-create");
 await expect(call()).rejects.toMatchObject({httpStatus:409});
 const before=await snapshot(db);
 await applyD1Migrations(db,[env.STAFF_CUSTOM_DRAFT]);
 expect(await snapshot(db)).toEqual(before);
 expect(await staffCount(db)).toBe(0);
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
 await expect(db.prepare("UPDATE access_roles SET status='archived' WHERE role_key='founder'").run()).rejects.toThrow();
 const id=await call();
 expect(await call()).toBe(id);
 expect(await staffCount(db)).toBe(1);
 expect(await service.getRole(founder,id,{})).toMatchObject({roleKey:"staff",roleType:"custom",status:"active",permissionKeys:[],permissionCount:0,assignmentCount:0});
 expect((await db.prepare("SELECT count(*) n FROM audit_events WHERE subject_id=? AND action='ACCESS_ROLE_CREATED'").bind(id).first()).n).toBe(1);
 expect((await db.prepare("SELECT count(*) n FROM command_receipts WHERE subject_id=? AND command_scope='access.ho-role.create'").bind(id).first()).n).toBe(1);
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
},120000);
it("D1 migration refuses an unexpected historical protected Staff without changing prior rows or triggers",async()=>{
 const db=env.MIGRATION_REHEARSAL_DB;
 await applyD1Migrations(db,env.TEST_MIGRATIONS);
 // Historical synthetic collision in isolated local D1 only.
 const at=new Date().toISOString(),id=createCanonicalId();
 await db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,'staff','Staff','system','active',?,?)").bind(id,at,at).run();
 const before=await snapshot(db);
 const triggers=async()=> (await db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger' AND name LIKE 'access_%' ORDER BY name").all()).results;
 const prior=await triggers();
 await expect(applyD1Migrations(db,[env.STAFF_CUSTOM_DRAFT])).rejects.toThrow();
 expect(await snapshot(db)).toEqual(before);
 expect(await triggers()).toEqual(prior);
 await expect(db.prepare("DELETE FROM access_roles WHERE id=?").bind(id).run()).rejects.toThrow();
 expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
},120000);
