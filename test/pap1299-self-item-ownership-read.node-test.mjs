// PAP-1299: actual SQLite eligibility/ownership query contracts, not a legacy Variant fixture.
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PinoriaSelfItemOwnershipReadService } from "../src/modules/pinoria/application/pinoria-self-item-ownership-read-service";


function expect(actual){return {
  toBe(expected){assert.equal(actual,expected)},
  toEqual(expected){assert.deepEqual(actual,expected)},
  toHaveLength(expected){assert.equal(actual.length,expected)},
  get rejects(){return {async toMatchObject(expected){
    await assert.rejects(actual,e=>{assert.equal(e.httpStatus,expected.httpStatus);return true});
  }}}
}}
const id=(n)=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
const asSelf=(n)=>id(n);
const asCenter=(n)=>id(n);
const fixture=()=>{
  const db=new DatabaseSync(":memory:");
  db.exec([
    "CREATE TABLE pinoria_selfs(id TEXT PRIMARY KEY,person_id TEXT,status TEXT,version INTEGER)",
    "CREATE TABLE centers(id TEXT PRIMARY KEY,status TEXT)",
    "CREATE TABLE person_student_profile_links(student_profile_id TEXT,person_id TEXT)",
    "CREATE TABLE student_center_affiliations(student_profile_id TEXT,center_id TEXT)",
    "CREATE TABLE person_staff_member_links(staff_member_id TEXT,person_id TEXT)",
    "CREATE TABLE workforce_staff_members(id TEXT,status TEXT)",
    "CREATE TABLE access_users(id TEXT,staff_member_id TEXT,status TEXT)",
    "CREATE TABLE access_role_assignments(user_id TEXT,role_id TEXT,scope_id TEXT,scope_type TEXT,status TEXT,effective_from TEXT,effective_until TEXT)",
    "CREATE TABLE access_roles(id TEXT,status TEXT)",
    "CREATE TABLE pinoria_items(id TEXT PRIMARY KEY,item_key TEXT,display_name TEXT,item_type TEXT,slot TEXT,status TEXT,asset_key TEXT,revision INTEGER)",
    "CREATE TABLE pinoria_self_item_ownership(self_id TEXT,item_id TEXT,status TEXT,revision INTEGER,provenance TEXT,first_granted_at TEXT,revoked_at TEXT,updated_at TEXT)"
  ].join(";")+";");
  const put=(table,fields,values)=>db.prepare(
    "INSERT INTO "+table+"("+fields.join(",")+") VALUES("+fields.map(()=>"?").join(",")+")").run(...(values));
  const time="2026-11-01T09:00:00.000Z";
  put("centers",["id","status"],[id(1),"active"]);
  put("centers",["id","status"],[id(2),"active"]);
  put("centers",["id","status"],[id(3),"inactive"]);
  put("pinoria_selfs",["id","person_id","status","version"],[id(11),id(10),"ACTIVE",3]);
  put("person_student_profile_links",["student_profile_id","person_id"],[id(12),id(10)]);
  put("student_center_affiliations",["student_profile_id","center_id"],[id(12),id(1)]);
  put("pinoria_selfs",["id","person_id","status","version"],[id(21),id(20),"ACTIVE",1]);
  put("person_staff_member_links",["staff_member_id","person_id"],[id(22),id(20)]);
  put("workforce_staff_members",["id","status"],[id(22),"active"]);
  put("access_users",["id","staff_member_id","status"],[id(23),id(22),"active"]);
  put("access_roles",["id","status"],[id(24),"active"]);
  put("access_role_assignments",["user_id","role_id","scope_id","scope_type","status","effective_from","effective_until"],[id(23),id(24),id(2),"CENTER","active","2025-01-01T00:00:00Z",null]);
  for(const [n,key,type,status] of [[31,"hair_1","WEARABLE","PUBLISHED"],[32,"hair_draft","WEARABLE","DRAFT"],[33,"set_1","SET","PUBLISHED"]])
    put("pinoria_items",["id","item_key","display_name","item_type","slot","status","asset_key","revision"],[id(n),key,key,type,"HAIR",status,"asset/"+key,1]);
  put("pinoria_self_item_ownership",["self_id","item_id","status","revision","provenance","first_granted_at","revoked_at","updated_at"],[id(11),id(31),"ACTIVE",1,"BO_MANUAL",time,null,time]);
  const connection={
    prepare(sql){
      const stmt=db.prepare(sql);
      return {bind(...vals){
        return {
          async first() {return (stmt.get(...(vals))??null);},
          async all() {return {results:stmt.all(...(vals))};}
        };
      }};
    }
  };
  return {db,service:new PinoriaSelfItemOwnershipReadService(connection,()=>new Date(time))};
};
describe("PAP-1299 Self + Item ownership reads fail closed",()=>{
  it("lists canonical ownership with Self version and no legacy Variant data",async()=>{
    const {db,service}=fixture();try{
      const result=await service.owned(asSelf(11),asCenter(1));
      expect(result.selfVersion).toBe(3);
      expect(result.items).toHaveLength(1);
      expect(result.items[0]?.itemId).toBe(id(31));
      expect(result.items[0]?.ownership.status).toBe("ACTIVE");
    }finally{db.close()}
  });
  it("catalog includes only published concrete Items and owned bool",async()=>{
    const {db,service}=fixture();try{
      const result=await service.catalog(asSelf(11),asCenter(1));
      expect(result.items.map(r=>r.itemId)).toEqual([id(31)]);
      expect(result.items[0]?.owned).toBe(true);
    }finally{db.close()}
  });
  it("revoked historical ownership stays visible, catalog flag becomes false",async()=>{
    const {db,service}=fixture();try{
      db.prepare("UPDATE pinoria_self_item_ownership SET status='REVOKED',revoked_at=? WHERE item_id=?").run("2026-11-01T09:01:00Z",id(31));
      expect((await service.owned(asSelf(11),asCenter(1))).items[0]?.ownership.status).toBe("REVOKED");
      expect((await service.catalog(asSelf(11),asCenter(1))).items[0]?.owned).toBe(false);
    }finally{db.close()}
  });
  it("denies cross-Center Self regardless of known UUID",async()=>{
    const {db,service}=fixture();try{
      await expect(service.owned(asSelf(11),asCenter(2))).rejects.toMatchObject({httpStatus:403});
      await expect(service.catalog(asSelf(21),asCenter(1))).rejects.toMatchObject({httpStatus:403});
    }finally{db.close()}
  });
  it("supports Staff-only Person Self when active CENTER role proof exists",async()=>{
    const {db,service}=fixture();try{
      const result=await service.owned(asSelf(21),asCenter(2));
      expect(result.selfVersion).toBe(1);
      expect(result.items).toEqual([]);
    }finally{db.close()}
  });
  it("rejects inactive Center, archived Self, expired role and inactive access user",async()=>{
    const {db,service}=fixture();try{
      await expect(service.owned(asSelf(11),asCenter(3))).rejects.toMatchObject({httpStatus:403});
      db.prepare("UPDATE pinoria_selfs SET status='ARCHIVED' WHERE id=?").run(id(11));
      await expect(service.owned(asSelf(11),asCenter(1))).rejects.toMatchObject({httpStatus:403});
      db.prepare("UPDATE access_role_assignments SET effective_until='2025-02-01T00:00:00Z'").run();
      await expect(service.owned(asSelf(21),asCenter(2))).rejects.toMatchObject({httpStatus:403});
      db.prepare("UPDATE access_role_assignments SET effective_until=NULL").run();
      db.prepare("UPDATE access_users SET status='suspended'").run();
      await expect(service.owned(asSelf(21),asCenter(2))).rejects.toMatchObject({httpStatus:403});
    }finally{db.close()}
  });
});
