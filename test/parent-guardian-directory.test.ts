import { describe, expect, it } from "vitest";
import { ParentGuardianDirectoryService } from "../src/modules/identity/application/parent-guardian-directory-service";

const parent = {id:"parent-1",display_name:"Nguyễn Văn A",version:2,linked_count:1,masked_contact:"090•••45",has_contact:1};
function fakeDb(rows:Record<string,unknown>[]=[parent]){
  const calls:Array<{sql:string;args:unknown[]}>=[];let sql="";
  const db={
    prepare:(query:string)=>{sql=query;return{bind:(...args:unknown[])=>({
      all:async()=>{calls.push({sql,args});return{results:rows};},
    })};},
  } as unknown as D1Database;
  return{db,calls};
}
describe("PAP-739 server-side Parent directory",()=>{
  it("fails closed without authorized Centers",async()=>{
    const f=fakeDb();
    const rows=await new ParentGuardianDirectoryService(f.db).list({centerIds:[]});
    expect(rows).toEqual([]);expect(f.calls).toHaveLength(0);
  });
  it("masks contacts before response and caps pagination",async()=>{
    const f=fakeDb();
    const rows=await new ParentGuardianDirectoryService(f.db).list({centerIds:null,limit:500});
    expect(rows).toEqual([{id:"parent-1",displayName:"Nguyễn Văn A",version:2,linkedStudentCount:1,maskedContact:"090•••45",attention:null}]);
    expect(f.calls[0]?.sql).toContain("substr(ci.normalized_value");
    expect(f.calls[0]?.sql).not.toMatch(/SELECT\s+ci\.normalized_value\s+AS/i);
    expect(f.calls[0]?.args.at(-1)).toBe(100);
  });
  it("scopes both row visibility AND count to the same authorized Center",async()=>{
    const f=fakeDb();
    await new ParentGuardianDirectoryService(f.db).list({centerIds:["center-a"],query:"Lan",limit:20});
    const statement=f.calls[0]!;
    expect(statement.sql.match(/rc\.center_id IN/g)).toHaveLength(2);
    expect(statement.args.filter(a=>a==="center-a")).toHaveLength(2);
    expect(statement.sql).toContain("g.status='ACTIVE'");
    expect(statement.sql).toContain("strftime('%Y-%m-%dT%H:%M:%fZ','now')");
  });
  it("never sends unmasked email or contact in search output",async()=>{
    const f=fakeDb([{...parent,masked_contact:"li•••@example.test",linked_count:0,has_contact:1}]);
    const rows=await new ParentGuardianDirectoryService(f.db).list({centerIds:null,query:"Lan"});
    expect(rows[0]?.maskedContact).toBe("li•••@example.test");
    expect(rows[0]?.attention).toBe("NO_STUDENT");
    expect(f.calls[0]?.sql).not.toMatch(/ci\.normalized_value LIKE/);
  });
});
