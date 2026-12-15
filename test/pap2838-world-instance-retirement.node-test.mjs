import assert from "node:assert/strict";
import {test} from "node:test";
import {dispatchPinoriaWorldTransport} from "../src/transport/bo/pinoria-world-transport.ts";
import {blocksLegacyWorldInstanceAccess} from "../src/transport/bo/world-definition-boundary.ts";
const id="019a0000-0000-7000-8000-000000000001";
const principal={externalProvider:"local_password",userId:id};
const root="pinoria/worlds";
const retired=[root+"/instances",root+"/learners",root+"/learners/"+id,root+"/students/"+id+"/live",root+"/learners/"+id+"/instances",root+"/instances/"+id,...["set-live","revoke","reactivate"].map(x=>root+"/instances/"+id+"/"+x),root+"/instances/"+id+"/scenes/"+id,root+"/instances/"+id+"/layers/"+id];
test("PAP-2838 all retired BO instance families fail before authority and DB, even with legacy grants",async()=>{
 let calls=0;const env={get DB(){calls++;throw Error("DB_MUST_NOT_BE_ACCESSED")}},access={async authorizeSurfaceEntry(){calls++},async authorize(){calls++}};
 for(const p of retired)for(const method of ["GET","POST","PUT","PATCH","DELETE","HEAD","OPTIONS"]){
  assert.equal(blocksLegacyWorldInstanceAccess(p),true);
  await assert.rejects(()=>dispatchPinoriaWorldTransport(env,{},access,principal,{path:p,method}),e=>e.httpStatus===403);
 }
 assert.equal(calls,0);
});
test("PAP-2838 preserves catalog, private HO definition paths and selected-Center Avatar route identity",async()=>{
 const preserved=[root,root+"/"+id,root+"/media",root+"/scenes/"+id,root+"/layers/"+id,"pinoria/avatars/"+id+"/world","pinoria/avatars/"+id+"/world/commands"];
 for(const p of preserved)assert.equal(blocksLegacyWorldInstanceAccess(p),false);
 assert.equal(await dispatchPinoriaWorldTransport({}, {}, {},principal,{path:preserved[5],method:"GET"}),null);
});
