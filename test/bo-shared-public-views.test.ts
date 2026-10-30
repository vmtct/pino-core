import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { PublicBoViewsService } from "../src/modules/bo-shared-views/application/public-view-service";
import {
  publicViewModulePolicy, validViewConfig, validViewName,
} from "../src/modules/bo-shared-views/domain/public-view-policy";

const actor="0199dc10-0000-7000-8000-000000000001";
const date="2026-10-22T00:00:00.000Z";
const fields=["id","name","status","center","role","email","start","tags"];
const basic={
  search:"",sort:null,filters:[],logic:"and",groupBy:null,
  hideEmptyGroups:true,columns:{order:[...fields],visible:[...fields]},
};
const config=(text:string)=>({...basic,search:text});
const database=env.DB;
const service=new PublicBoViewsService(database);
beforeEach(async()=>{
  await database.prepare("DELETE FROM bo_shared_public_view_audit").run();
  await database.prepare("DELETE FROM bo_shared_public_views").run();
  await database.prepare("INSERT OR IGNORE INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)")
    .bind(actor,date,date).run();
});
describe("PAP-886 shared public view persistence",()=>{
  it("creates, lists and updates with actual D1 and immutable version",async()=>{
    const created=await service.create("staff",actor,{name:"Staff Current",config:config("first")});
    expect(created.version).toBe(1);
    expect(created.position).toBe(0);
    expect(created.moduleKey).toBe("staff");
    const second=await service.create("staff",actor,{name:"Second",config:config("second")});
    expect(second.position).toBe(1);
    expect((await service.list("staff")).map(v=>v.name)).toEqual(["Staff Current","Second"]);
    const updated=await service.update("staff",created.id,actor,{expectedVersion:1,config:config("renewal")});
    expect(updated.version).toBe(2);
    expect((await service.list("staff"))[0]?.config.search).toBe("renewal");
    await expect(service.update("staff",created.id,actor,{expectedVersion:1,config:config("lost")})).rejects.toMatchObject({httpStatus:409});
    expect((await service.list("staff"))[0]?.config.search).toBe("renewal");
    const renamed=await service.rename("staff",created.id,actor,{expectedVersion:2,name:"Active Staff"});
    expect(renamed.version).toBe(3);
    await expect(service.remove("staff",created.id,actor,2)).rejects.toMatchObject({httpStatus:409});
    await service.remove("staff",created.id,actor,3);
    expect((await service.list("staff")).map(v=>v.name)).toEqual(["Second"]);
    const audit=await database.prepare("SELECT operation FROM bo_shared_public_view_audit WHERE module_key='staff' ORDER BY occurred_at, rowid").all<{operation:string}>();
    expect(audit.results.map(v=>v.operation)).toEqual(["create","create","update","rename","delete"]);
  });

  it("reorders a complete versioned list atomically, without partial stale updates",async()=>{
    const a=await service.create("staff",actor,{name:"A",config:basic});
    const b=await service.create("staff",actor,{name:"B",config:basic});
    const result=await service.reorder("staff",actor,[
      {id:b.id,expectedVersion:1,position:0},{id:a.id,expectedVersion:1,position:1},
    ]);
    expect(result.map(x=>x.name)).toEqual(["B","A"]);
    expect(result.map(x=>x.version)).toEqual([2,2]);
    await expect(service.reorder("staff",actor,[
      {id:a.id,expectedVersion:1,position:0},{id:b.id,expectedVersion:2,position:1},
    ])).rejects.toMatchObject({httpStatus:409});
    expect((await service.list("staff")).map(v=>v.name)).toEqual(["B","A"]);
    const audit=await database.prepare("SELECT operation FROM bo_shared_public_view_audit WHERE operation='reorder'").all();
    expect(audit.results.length).toBe(1);
  });

  it("persists and versions Subscription view metadata in one GLOBAL module namespace", async () => {
    const subscriptionColumns=["id","pathDisplayName","pathProgramId","studentDisplayName","lifecycle","weeklyCommitment","serviceStartsOn","contractualEndsOn","effectiveAvailableUnits","finalAmountMinor"];
    const subscriptionConfig={...basic,columns:{
      order:subscriptionColumns,visible:subscriptionColumns,frozenThrough:"studentDisplayName",
    }};
    const created=await service.create("subscriptions",actor,{name:"PINO All Subscriptions",config:subscriptionConfig});
    expect(created.moduleKey).toBe("subscriptions");
    expect(created.version).toBe(1);
    expect(created.config.columns.frozenThrough).toBe("studentDisplayName");
    expect(await service.list("staff")).toEqual([]);
    expect((await service.list("subscriptions"))[0]?.id).toBe(created.id);
    const updated=await service.update("subscriptions",created.id,actor,{expectedVersion:1,
      config:{...subscriptionConfig,search:"Piano"},
    });
    expect(updated.version).toBe(2);
    await expect(service.update("subscriptions",created.id,actor,{expectedVersion:1,
      config:{...subscriptionConfig,search:"stale"},
    })).rejects.toMatchObject({httpStatus:409});
    expect((await service.list("subscriptions"))[0]?.config.search).toBe("Piano");
  });

  it("isolates module namespaces, rejects absent module and malformed field configs",async()=>{
    await service.create("staff",actor,{name:"Staff",config:basic});
    expect(await service.list("audit")).toEqual([]);
    await expect(service.list("imaginary")).rejects.toMatchObject({httpStatus:400});
    await expect(service.create("staff",actor,{name:"Unsafe",config:{...basic,
      sort:{field:"privateBank",direction:"asc"}}})).rejects.toMatchObject({httpStatus:400});
    await expect(service.create("staff",actor,{name:"Bad",config:{...basic,
      filters:[{field:"status",operator:"sql",value:"x"}]}})).rejects.toMatchObject({httpStatus:400});
    expect((await service.list("staff")).length).toBe(1);
    expect(publicViewModulePolicy("staff").readPermission).toBe("staff.record.view");
    expect(()=>publicViewModulePolicy("bad-module")).toThrow();
    expect(()=>validViewName(" ")).toThrow();
    expect(()=>validViewName("Unsafe\nHeader")).toThrow();
    expect(()=>validViewName("Unsafe\u0000Value")).toThrow();
    expect(validViewName("  Lớp Piano  ")).toBe("Lớp Piano");
    expect(()=>validViewConfig({...basic,columns:{order:["id"],visible:["unknown"]}},"staff")).toThrow();
  });
});
