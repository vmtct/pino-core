import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {createPublishedLessonReader,createCoreMissionLessonReader,dispatchCoreMissionLessonCandidate,dispatchCoreMissionLessonRpcCandidate} from "../src/modules/learning-mission/application/lesson-reader-native.ts";

const id=n=>"01900000-0000-7000-8000-"+String(n).padStart(12,"0");
const C=id(1),S=id(2),M=id(3),U=id(4),T=id(5),R=id(6),PATH=id(7),A=id(8),B="4398156e-326f-818f-b5fd-ee8985581e43",mediaId="4398156e-326f-818f-b5fd-ee8985581e44",date="2026-12-17";
const scope={centerId:C,studentId:S,runningClassId:R,localDate:date,teachingContextKey:R+":"+date};
const ctx={requestId:id(10),environment:"development",actor:{actorType:"user",actorId:U,subject:"synthetic"}};
const principal={userId:U,staffMemberId:T,externalProvider:"local_password",externalSubject:"synthetic",email:"synthetic@example.invalid"};
const route=(patch={})=>"learning/mission-assignments/"+A+"/lesson-plan?"+new URLSearchParams({...scope,missionId:M,...patch});
function setup(useDefaultMedia=false){
 const dbNative=new DatabaseSync(":memory:");dbNative.exec("CREATE TABLE student_mission_assignments(id TEXT PRIMARY KEY,center_id TEXT,student_profile_id TEXT,mission_id TEXT,mission_code_snapshot TEXT,mission_name_snapshot TEXT,context_key TEXT,context_label TEXT,status TEXT,assigned_at TEXT,assigned_by_user_id TEXT,updated_at TEXT,updated_by_user_id TEXT,cancelled_at TEXT,cancelled_reason TEXT,version INTEGER)");
 dbNative.prepare("INSERT INTO student_mission_assignments VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(A,C,S,M,"SYN","Synthetic",scope.teachingContextKey,null,"ASSIGNED",date,U,date,U,null,null,1);
 const db={prepare:q=>({bind:(...args)=>({first:async()=>dbNative.prepare(q).get(...args)??null})})};
 let active=true,feature=true,roster=true,mapping=true,proofCalls=0,providerCalls=0,mediaCalls=0;
 const denied=()=>{throw Error("synthetic denial");};
 const access={validatePrincipal:async()=>{if(!active)denied();return principal;},
  authorizeSurface:async(p,s,r,proof)=>{if(s!=="TOS"||r.centerId!==C||!proof?.active)denied();},
  getAuthorizedCenterScope:async()=>({global:false,centerIds:[C]}),
  authorize:async(_p,key,r)=>{if(key!=="session.roster.view"||r.centerId!==C||r.runningClassId!==R||r.pathId!==PATH)denied();}};
 const projector={projectDay:async()=>({centerId:C,localDate:date,occurrences:[{runningClassId:R,teachingContextKey:scope.teachingContextKey,occurrence:{status:"PROJECTED",centerId:C,runningClassId:R,localDate:date,pathProgramId:PATH},roster:roster?[{studentProfileId:S,status:"CANDIDATE"}]:[]}]})};
 const deps={db,access,projector,getProof:async()=>{proofCalls++;return {staffMemberId:T,active};},authorizeLessonRead:async(p,s,m)=>{if(!feature||p.userId!==U||s.centerId!==C||m!==M)denied();},
  getEditorialMapping:async m=>mapping?{missionId:m,reference:B,revision:"R1",admitted:true}:null,allowedRoots:[B],client:{
   page:async p=>{providerCalls++;return {id:p};},children:async()=>{providerCalls++;return {results:[{id:mediaId,type:"image",image:{type:"file",file:{url:"https://assets.example.test/private"}}}],has_more:false};}},
  allowedMediaHosts:["assets.example.test"],...(useDefaultMedia?{}:{fetchMedia:async()=>{mediaCalls++;return new Response(Uint8Array.from([137,80,78,71,13,10,26,10]),{headers:{"content-type":"image/png"}});}})};
 const reader=createCoreMissionLessonReader(deps);
 const dispatch=(path=route(),method="GET",c=ctx,p=principal)=>dispatchCoreMissionLessonCandidate(reader,c,p,{path,method});
 return {dbNative,deps,reader,dispatch,setActive:v=>active=v,setFeature:v=>feature=v,setRoster:v=>roster=v,setMapping:v=>mapping=v,stats:()=>({proofCalls,providerCalls,mediaCalls})};
}
test("native Core authorization + actual AssignmentService SQLite read, private JSON and media",async()=>{const x=setup();try{
 const r=await x.dispatch();assert.equal(r.status,200);assert.equal(r.headers.get("cache-control"),"private, no-store");const data=await r.json();assert.ok(data.data.blocks[0].mediaPath);assert.ok(!JSON.stringify(data).includes("assets.example"));assert.equal(x.stats().providerCalls,2);assert.ok(x.stats().proofCalls>=2);
 const u=route().replace("/lesson-plan?","/lesson-plan/media/"+mediaId+"?");const m=await x.dispatch(u);assert.equal(m.status,200);assert.equal(m.headers.get("content-type"),"image/png");assert.equal(x.stats().mediaCalls,1);
}finally{x.dbNative.close();}});
test("native Core denies wrong Center / occurrence or noncandidate student before provider",async()=>{for(const patch of [{centerId:id(99)},{runningClassId:id(98),teachingContextKey:id(98)+":"+date},{studentId:id(97)}]){const x=setup();try{const r=await x.dispatch(route(patch)).catch(e=>e);assert.ok(r.status===403||r.status===503||r.httpStatus===403);assert.equal(x.stats().providerCalls,0);}finally{x.dbNative.close();}}});
test("canonical Assignment mismatched Mission/status fails before provider",async()=>{const x=setup();try{let r=await x.dispatch(route({missionId:id(99)}));assert.ok([403,503].includes(r.status));x.dbNative.exec("UPDATE student_mission_assignments SET status='CANCELLED'");r=await x.dispatch();assert.equal(r.status,403);assert.equal(x.stats().providerCalls,0);}finally{x.dbNative.close();}});
test("stale or revoked staff/feature, fresh admission on cache hit",async()=>{const x=setup();try{assert.equal((await x.dispatch()).status,200);x.setActive(false);let r=await x.dispatch().catch(e=>e);assert.notEqual(r.status,200);assert.equal(x.stats().providerCalls,2);x.setActive(true);x.setFeature(false);r=await x.dispatch().catch(e=>e);assert.notEqual(r.status,200);assert.equal(x.stats().providerCalls,2);}finally{x.dbNative.close();}});
test("mapping revoked, media copied across block, no production/support/anonymous",async()=>{const x=setup();try{x.setMapping(false);assert.equal((await x.dispatch()).status,404);x.setMapping(true);const url=route().replace("/lesson-plan?","/lesson-plan/media/"+id(99)+"?");assert.equal((await x.dispatch(url)).status,404);assert.equal(x.stats().mediaCalls,0);
 for(const bad of [{...ctx,environment:"production"},{...ctx,actor:{actorType:"public_anonymous"}},{...ctx,actor:{...ctx.actor,support:{mode:"VIEW"}}}])await assert.rejects(x.dispatch(route(),"GET",bad),e=>e.httpStatus===403);
}finally{x.dbNative.close();}});
test("exact candidate route: reject POST, duplicate queries and arbitrary source URL",async()=>{const x=setup();try{assert.equal(await x.dispatch("learning/mission-assignments"),null);for(const [url,method] of [[route(),"POST"],[route()+"&centerId="+C,"GET"],[route()+"&url=https://evil.test","GET"]])await assert.rejects(x.dispatch(url,method),e=>e.httpStatus===400);assert.equal(x.stats().providerCalls,0);}finally{x.dbNative.close();}});

test("Core RPC candidate emits bounded binary ABI, not raw provider URL",async()=>{const x=setup();try{
 const url=route().replace("/lesson-plan?","/lesson-plan/media/"+mediaId+"?");
 const r=await dispatchCoreMissionLessonRpcCandidate(x.reader,ctx,principal,{method:"GET",path:url});
 assert.equal(r.status,200);assert.equal(r.body.kind,"PAP2524_PRIVATE_MEDIA_V1");assert.equal(r.body.base64,"iVBORw0KGgo=");assert.equal(r.body.contentType,"image/png");assert.ok(!JSON.stringify(r).includes("assets.example"));
 const json=await dispatchCoreMissionLessonRpcCandidate(x.reader,ctx,principal,{method:"GET",path:route()});assert.equal(json.status,200);assert.ok(json.body.data.blocks.length);
}finally{x.dbNative.close();}});

test("bounded Notion diagnostics use fixed categories without provider URL, payload or token",async()=>{
 const {createBoundedNotionClient}=await import("../src/modules/learning-mission/application/mission-lesson-service.ts");
 const cases=[
  {fetcher:async()=>{throw Error("SENSITIVE_PROVIDER_URL");},expected:"LESSON_PROVIDER_UNAVAILABLE",signal:["page","network",undefined]},
  {fetcher:async()=>new Response("SENSITIVE_PAYLOAD",{status:503}),expected:"LESSON_PROVIDER_UNAVAILABLE",signal:["page","http",503]},
  {fetcher:async()=>new Response("SENSITIVE_PAYLOAD",{status:403}),expected:"LESSON_SOURCE_UNAVAILABLE",signal:["page","http",403]},
  {fetcher:async()=>new Response("SENSITIVE_PAYLOAD",{status:200}),expected:"LESSON_INVALID_PROVIDER_RESPONSE",signal:["page","payload",200]},
 ];
 for(const c of cases){const signals=[],client=createBoundedNotionClient({token:"SENSITIVE_TOKEN",version:"2022-06-28",fetcher:c.fetcher,onFailure:(...args)=>signals.push(args)});await assert.rejects(client.page(B),e=>e.code===c.expected);assert.deepEqual(signals,[c.signal]);assert.ok(!JSON.stringify(signals).includes("SENSITIVE"));}
});
test("default Notion transport preserves Workers global fetch receiver",async()=>{
 const {createBoundedNotionClient}=await import("../src/modules/learning-mission/application/mission-lesson-service.ts");
 const original=globalThis.fetch,calls=[],signals=[];
 try{
  globalThis.fetch=async function(url,init){
   assert.equal(this,globalThis,"Workers fetch receiver must be globalThis");
   calls.push([url,init.method,init.headers["Notion-Version"],init.redirect]);
   return new Response(JSON.stringify({ok:true}),{headers:{"content-type":"application/json"}});
  };
  const client=createBoundedNotionClient({token:"synthetic-test-token",version:"2022-06-28",onFailure:(...args)=>signals.push(args)});
  assert.deepEqual(await client.page(B),{ok:true});
  assert.deepEqual(await client.children(B),{ok:true});
  assert.deepEqual(calls,[["https://api.notion.com/v1/pages/"+B,"GET","2022-06-28","manual"],["https://api.notion.com/v1/blocks/"+B+"/children?page_size=100","GET","2022-06-28","manual"]]);
  assert.deepEqual(signals,[]);
 }finally{globalThis.fetch=original;}
});

test("default private media transport preserves receiver and sends no provider token",async()=>{
 const original=globalThis.fetch,calls=[];let x;
 try{
  globalThis.fetch=async function(url,init){
   assert.equal(this,globalThis);
   assert.equal(init.headers,undefined);
   calls.push([url,init.method,init.redirect]);
   return new Response(Uint8Array.from([137,80,78,71,13,10,26,10]),{headers:{"content-type":"image/png"}});
  };
  x=setup(true);
  const url=route().replace("/lesson-plan?","/lesson-plan/media/"+mediaId+"?");
  const result=await x.dispatch(url);
  assert.equal(result.status,200);
  assert.deepEqual(calls,[["https://assets.example.test/private","GET","manual"]]);
 }finally{globalThis.fetch=original;x?.dbNative.close();}
});

test("Notion transport never follows redirects or discloses redirect target",async()=>{
 const {createBoundedNotionClient}=await import("../src/modules/learning-mission/application/mission-lesson-service.ts");
 for(const status of [301,302,303,307,308]){
  const calls=[],signals=[],client=createBoundedNotionClient({token:"synthetic",version:"2022-06-28",fetcher:async(url,init)=>{
   calls.push(url);assert.equal(init.redirect,"manual");
   return new Response(null,{status,headers:{location:"https://untrusted.invalid/redirect"}});
  },onFailure:(...args)=>signals.push(args)});
  await assert.rejects(client.page(B),e=>e.code==="LESSON_PROVIDER_UNAVAILABLE");
  assert.deepEqual(calls,["https://api.notion.com/v1/pages/"+B]);assert.deepEqual(signals,[["page","http",status]]);
 }
});
test("private media never follows redirects or returns redirected bytes",async()=>{
 const original=globalThis.fetch;let x;
 try{
  const calls=[];globalThis.fetch=async function(url,init){calls.push([url,init.redirect,init.headers]);return new Response(null,{status:302,headers:{location:"https://untrusted.invalid/redirect"}});};
  x=setup(true);
  const result=await x.dispatch(route().replace("/lesson-plan?","/lesson-plan/media/"+mediaId+"?"));
  assert.equal(result.status,404);assert.deepEqual(calls,[["https://assets.example.test/private","manual",undefined]]);
 }finally{globalThis.fetch=original;x?.dbNative.close();}
});

test('PMS private Reader enforces assignment, ACL and active version without a provider',async()=>{
 const x=setup();
 try{
  x.dbNative.exec("CREATE TABLE learning_missions(id TEXT,code TEXT,name TEXT,version INTEGER,status TEXT)");
  x.dbNative.prepare("INSERT INTO learning_missions VALUES (?,?,?,1,'ACTIVE')").run(M,'AC','Lesson');
  const data={schema:'pino.lesson/1',missionId:M,code:'AC',version:1,revision:1,sections:Array.from({length:8},(_,i)=>({heading:String(i),markdown:'- [ ] A',checklist:['A']}))};
  const raw=JSON.stringify(data),sha256=(await import('node:crypto')).createHash('sha256').update(raw).digest('hex');
  let gets=0,permissions=0,proofs=0,revoke=false;
  const permission=x.deps.authorizeLessonRead,proof=x.deps.getProof;
  x.deps.getProof=async(...args)=>{
   proofs++;
   await Promise.resolve();
   assert.equal(permissions,proofs,"lesson authorization starts before proof resolves");
   return proof(...args);
  };
  x.deps.authorizeLessonRead=async(...args)=>{permissions++;return permission(...args)};
  const reader=createPublishedLessonReader(x.deps,{get:async key=>{if(key==="lessons/registry/v1.json")return {etag:"one",size:200,json:async()=>({schema:"pino.lesson-registry/1",entries:[{...data,sha256}]})};gets++;if(revoke)x.setFeature(false);return {size:raw.length,text:async()=>raw}}},{...data,sha256});
  const read=()=>dispatchCoreMissionLessonCandidate(reader,{...ctx,environment:'staging'},principal,{path:route(),method:'GET'}).catch(e=>e);
  const result=await read();
  assert.equal(result.status,200);assert.equal((await result.json()).data.blocks.length,16);
  assert.equal(proofs,2);assert.equal(permissions,2);
  x.setFeature(false);assert.notEqual((await read()).status,200);x.setFeature(true);
  assert.equal(gets,1);
  revoke=true;
  assert.notEqual((await read()).status,200);
  assert.equal(gets,2);
  x.setFeature(true);revoke=false;
  x.dbNative.exec("UPDATE learning_missions SET version=2");assert.notEqual((await read()).status,200);
  x.dbNative.exec("UPDATE learning_missions SET version=1; UPDATE student_mission_assignments SET status='CANCELLED'");
  assert.equal((await read()).status,403);assert.equal(gets,2);assert.equal(x.stats().providerCalls,0);
 }finally{x.dbNative.close()}
});
