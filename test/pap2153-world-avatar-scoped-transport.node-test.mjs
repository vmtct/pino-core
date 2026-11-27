import assert from "node:assert/strict";
import {test} from "node:test";
import {parseAvatarWorldCommand,dispatchAvatarWorldScoped,projectAvatarWorldCapabilities} from "../src/transport/bo/world-avatar-scoped-transport.ts";
const id=n=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
test("PAP-2153 exact parser rejects overposting, wrong IDs, stale shape and destructive operation",()=>{
 const grant={kind:"grant",worldId:id(2),label:" QA ",expectedVersion:1};
 assert.deepEqual(parseAvatarWorldCommand(grant),{...grant,label:"QA"});
 for(const bad of [{...grant,studentProfileId:id(3)},{...grant,centerId:id(4)},{...grant,expectedVersion:0},{...grant,worldId:"bad"},{kind:"revoke",instanceId:id(5),expectedVersion:1},{kind:"scene",instanceId:id(5),sceneId:id(6),expectedVersion:1,accessible:"true"}])assert.throws(()=>parseAvatarWorldCommand(bad),e=>e.httpStatus===400);
});
test("PAP-2153 unmounted admission fails closed, requires exact actor, selected Center, independent view/mutation keys before any DB",async()=>{
 const principal={externalProvider:"local_password",userId:id(1)},ctx={actor:{actorType:"user",actorId:id(1)}},scope={centerId:id(2)};
 let dbReads=0;const env={DB:{prepare(){dbReads++;throw Error("DB_NOT_EXPECTED")}}};
 const events=[],access={async validatePrincipal(){events.push("principal")},async authorizeSurface(p,s,r){assert.equal(s,"BO");assert.deepEqual(r,scope);events.push("BO")},async authorize(p,k,r){assert.deepEqual(r,scope);events.push(k)}};
 const request={path:"pinoria/avatars/"+id(3)+"/world/commands",method:"POST",resource:scope,body:{kind:"live",instanceId:id(4),expectedVersion:1},idempotencyKey:"qa"};
 const policy=async(p,k,r)=>{assert.deepEqual(r,scope);events.push(k);if(k==="pinoria.world.avatar.set_live")throw Error("DENIED_MUTATION")};
 await assert.rejects(()=>dispatchAvatarWorldScoped(env,ctx,access,principal,request),e=>e.httpStatus===403);
 await assert.rejects(()=>dispatchAvatarWorldScoped(env,ctx,access,{...principal,externalProvider:"staff_pin"},request,policy),e=>e.httpStatus===403);
 await assert.rejects(()=>dispatchAvatarWorldScoped(env,{actor:{actorType:"user",actorId:id(8)}},access,principal,request,policy),e=>e.httpStatus===403);
 await assert.rejects(()=>dispatchAvatarWorldScoped(env,ctx,access,principal,{...request,resource:{...scope,pathId:id(9)}},policy),e=>e.httpStatus===400);
 await assert.rejects(()=>dispatchAvatarWorldScoped(env,ctx,access,principal,request,policy),/DENIED_MUTATION/);
 assert.deepEqual(events,["principal","BO","pinoria.avatar.directory.view","pinoria.self.loadout.view","pinoria.world.avatar.view","pinoria.world.avatar.set_live"]);
 assert.equal(dbReads,0);
 assert.equal(await dispatchAvatarWorldScoped(env,ctx,access,principal,{...request,path:"pinoria/worlds/instances"},policy),null);
});
test("PAP-2153 presentation capabilities are separate selected-Center decisions; errors are not grants",async()=>{
 const {DomainError}=await import("../src/platform/errors/domain-error.ts");
 const {ErrorCode}=await import("../src/platform/errors/error-codes.ts");
 const principal={externalProvider:"local_password",userId:id(1)},scope={centerId:id(2)},events=[];
 const deny=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"denied",category:"forbidden",httpStatus:403});
 const policy=async(p,k,r)=>{assert.equal(p,principal);assert.equal(r,scope);events.push(k);if(k!=="pinoria.world.avatar.configure")throw deny()};
 assert.deepEqual(await projectAvatarWorldCapabilities(principal,scope,policy),{grant:false,configure:true,setLive:false});
 assert.deepEqual(events,["pinoria.world.avatar.grant","pinoria.world.avatar.configure","pinoria.world.avatar.set_live"]);
 assert.deepEqual(await projectAvatarWorldCapabilities(principal,scope,async()=>{throw deny()}),{grant:false,configure:false,setLive:false});
 await assert.rejects(()=>projectAvatarWorldCapabilities(principal,scope,async()=>{throw Error("authority unavailable")}),/authority unavailable/);
});
test("PAP-2153 greenfield custom role actual repository grants enforce exact Center and independent action scope",async()=>{
 const {DatabaseSync}=await import("node:sqlite");
 const {AccessService}=await import("../src/modules/access-control/application/access-service.ts");
 const db=new DatabaseSync(":memory:");
 try{
  db.exec(`
   CREATE TABLE access_users(id TEXT PRIMARY KEY,staff_member_id TEXT,status TEXT);
   CREATE TABLE access_roles(id TEXT PRIMARY KEY,role_key TEXT,role_type TEXT,status TEXT);
   CREATE TABLE access_permissions(id TEXT PRIMARY KEY,permission_key TEXT);
   CREATE TABLE access_role_permissions(role_id TEXT,permission_id TEXT);
   CREATE TABLE access_role_assignments(id TEXT PRIMARY KEY,user_id TEXT,role_id TEXT,scope_type TEXT,scope_id TEXT,status TEXT,effective_from TEXT,effective_until TEXT);
  `);
  const principal={userId:id(70),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic-only",email:"world@example.invalid"};
  const scope={centerId:id(71)},foreign={centerId:id(72)},role=id(73),assignment=id(74);
  const keys=["team.bo.access","pinoria.avatar.directory.view","pinoria.self.loadout.view","pinoria.world.avatar.view","pinoria.world.avatar.grant","pinoria.world.avatar.configure","pinoria.world.avatar.set_live"];
  db.prepare("INSERT INTO access_users VALUES(?,NULL,'active')").run(principal.userId);
  db.prepare("INSERT INTO access_roles VALUES(?,'world-qa-custom','custom','active')").run(role);
  db.prepare("INSERT INTO access_role_assignments VALUES(?,?,?,'CENTER',?,'active','2000-01-01T00:00:00Z',NULL)").run(assignment,principal.userId,role,scope.centerId);
  keys.forEach((key,n)=>db.prepare("INSERT INTO access_permissions VALUES(?,?)").run(id(80+n),key));
  for(let n=0;n<5;n++)db.prepare("INSERT INTO access_role_permissions VALUES(?,?)").run(role,id(80+n));
  let learnerReads=0;
  const executor={prepare(sql){
   if(sql.includes("FROM pinoria_selfs")){learnerReads++;throw Error("LOCAL_LEARNER_BOUNDARY")}
   return {bind(...args){return {async all(){return {results:db.prepare(sql).all(...args)}},async first(){return db.prepare(sql).get(...args)??null}}}}
  }};
  const access=new AccessService(executor),authorize=(p,k,r)=>access.authorize(p,k,r);
  const ctx={actor:{actorType:"user",actorId:principal.userId}};
  const request={path:"pinoria/avatars/"+id(75)+"/world",method:"GET",resource:scope};
  const command={...request,path:request.path+"/commands",method:"POST",body:{kind:"live",instanceId:id(76),expectedVersion:1},idempotencyKey:"synthetic-qa"};
  const dispatch=(r,c=ctx)=>dispatchAvatarWorldScoped({DB:executor},c,access,principal,r,authorize);
  const denied=async(r,c=ctx)=>assert.rejects(()=>dispatch(r,c),e=>e.httpStatus===403);
  assert.deepEqual(await projectAvatarWorldCapabilities(principal,scope,authorize),{grant:true,configure:false,setLive:false});
  assert.deepEqual(await projectAvatarWorldCapabilities(principal,foreign,authorize),{grant:false,configure:false,setLive:false});
  await denied({...request,resource:foreign});await denied(command);await denied(request,{actor:{...ctx.actor,support:{}}});assert.equal(learnerReads,0);
  await assert.rejects(()=>dispatch(request),/LOCAL_LEARNER_BOUNDARY/);assert.equal(learnerReads,1);
  db.prepare("UPDATE access_role_assignments SET scope_type='GLOBAL',scope_id=NULL WHERE id=?").run(assignment);
  await denied(request);assert.deepEqual(await projectAvatarWorldCapabilities(principal,scope,authorize),{grant:false,configure:false,setLive:false});
  db.prepare("UPDATE access_role_assignments SET scope_type='CENTER',scope_id=? WHERE id=?").run(scope.centerId,assignment);
  db.prepare("UPDATE access_role_assignments SET effective_until='2001-01-01T00:00:00Z' WHERE id=?").run(assignment);await denied(request);
  db.prepare("UPDATE access_role_assignments SET effective_until=NULL,status='revoked' WHERE id=?").run(assignment);await denied(request);
  db.prepare("UPDATE access_role_assignments SET status='active' WHERE id=?").run(assignment);
  db.prepare("UPDATE access_roles SET status='archived' WHERE id=?").run(role);await denied(request);
  db.prepare("UPDATE access_roles SET status='active' WHERE id=?").run(role);
  db.prepare("DELETE FROM access_role_permissions WHERE role_id=? AND permission_id=?").run(role,id(83));await denied(request);
  assert.equal(learnerReads,1);
 }finally{db.close()}
});
