import {test} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {Buffer} from "node:buffer";
import {describeWorldFrameSnapshot,readStableWorldFrame} from "../src/modules/pinoria/application/world-avatar-stable-frame.ts";
import {readAuthorizedWorldFrameMedia} from "../src/transport/bo/world-avatar-preview-media.ts";
import {readAuthorizedSelfLoadoutMedia} from "../src/transport/bo/pinoria-self-loadout-media.ts";
import {SELF_EQUIPMENT_SLOTS,SELF_COMPOSITE_LAYER_ORDER} from "../src/modules/pinoria/domain/pinoria-self-loadout-rules.ts";
const id=n=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
const center=id(1),self=id(2),set=id(5),bytes=new Uint8Array([137,80,78,71,13,10,26,10,1]);
const sha=createHash("sha256").update(bytes).digest("hex");
const item=(slot,n)=>({itemId:id(n),slot,displayName:"Synthetic "+slot,itemRevision:1,assetKey:"private-key-"+n,assetSha256:sha,assetMimeType:"image/png",positionX:0,positionY:0,scale:1,rotationDegrees:null});
const base=()=>({selfId:self,selfVersion:3,version:2,setItemId:null,membershipRevision:null,members:[],ready:true,base:{selfId:self,version:4,ready:true,renderStack:[...SELF_COMPOSITE_LAYER_ORDER],slots:{...Object.fromEntries(SELF_EQUIPMENT_SLOTS.map(s=>[s,null])),HAIR:item("HAIR",3),FACE:item("FACE",4),OUTFIT:item("OUTFIT",6)}}});
const active=()=>({...base(),setItemId:set,membershipRevision:7,members:[item("HAIR",3),item("FACE",4),item("OUTFIT",6)]});
const target={kind:"slot",slot:"HAIR",itemId:id(3)};
const setTarget={kind:"setMember",index:0,slot:"HAIR",itemId:id(3)};
async function binding(s,t=target){const frame=await describeWorldFrameSnapshot(s,center);assert(frame);return {revision:frame.revision,fingerprint:frame.fingerprint,target:t};}
function fixture(states,options={}){
 let reads=0,gets=0,auth=0;
 return {read:async()=>states[Math.min(reads++,states.length-1)],authorize:async()=>{if(++auth===options.denyAt)throw Error("DENIED")},
 bucket:{get:async key=>{gets++;assert.equal(key,"private-key-3");return {size:bytes.length,httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-ITEM/V1",contentSha256:options.badHash?"0".repeat(64):sha},arrayBuffer:async()=>options.badBytes?new Uint8Array(bytes.length).buffer:bytes.buffer.slice(0)}}},
 counts:()=>({reads,gets,auth})};
}
const denied=e=>e?.httpStatus===404;
test("PAP-2186 fingerprint binds complete frame without exposing private metadata",async()=>{
 const a=base(),b=base();b.base.slots.FACE.positionX=3;
 const x=await describeWorldFrameSnapshot(a,center),y=await describeWorldFrameSnapshot(b,center);
 assert.match(x.fingerprint,/^[0-9a-f]{64}$/);assert.notEqual(x.fingerprint,y.fingerprint);
 assert(!JSON.stringify(x).includes("private-key"));assert(!JSON.stringify(x).includes(sha));
 assert.equal((await readStableWorldFrame(async()=>a,center)).fingerprint,x.fingerprint);
});
test("PAP-2186 canonical private slot and Set readers return exact hashed bytes",async()=>{
 for(const [s,t] of [[base(),target],[active(),setTarget]]){
  const f=fixture([s,s]),result=await readAuthorizedWorldFrameMedia(await binding(s,t),center,f.read,f.authorize,f.bucket);
  assert.deepEqual(Buffer.from(result.bytesBase64,"base64"),Buffer.from(bytes));assert.equal(result.mimeType,"image/png");assert.equal(result.byteSize,bytes.length);
  assert.equal(f.counts().gets,1);assert.equal(f.counts().reads,2);
 }
});
test("PAP-2186 stale revision, full frame drift, wrong target/Center reject before bucket",async()=>{
 const a=base(),stale=base();stale.base.version++;
 const drift=base();drift.base.slots.FACE.positionX=9;
 const b=await binding(a);
 for(const [s,c,bind] of [[stale,center,b],[drift,center,b],[a,id(99),b],[a,center,{...b,target:{...target,itemId:id(99)}}],[active(),center,b],[a,center,{...b,fingerprint:"bad"}]]){
  const f=fixture([s]);await assert.rejects(()=>readAuthorizedWorldFrameMedia(bind,c,f.read,f.authorize,f.bucket),denied);assert.equal(f.counts().gets,0);
 }
});
test("PAP-2186 replace clear or unrelated asset drift after bucket never returns old bytes",async()=>{
 const a=active(),b=await binding(a,setTarget),changed=active();changed.members[1].assetSha256="b".repeat(64);
 for(const last of [base(),{...active(),version:3},changed]){
  const f=fixture([a,last]);await assert.rejects(()=>readAuthorizedWorldFrameMedia(b,center,f.read,f.authorize,f.bucket),denied);assert.equal(f.counts().gets,1);
 }
});
test("PAP-2186 real existing hash and metadata checks preserved",async()=>{
 const s=base(),b=await binding(s);
 for(const opts of [{badHash:true},{badBytes:true}]){
  const f=fixture([s,s],opts);await assert.rejects(()=>readAuthorizedWorldFrameMedia(b,center,f.read,f.authorize,f.bucket),denied);assert.equal(f.counts().gets,1);
 }
});
test("PAP-2186 denied authority before and after media remains denied",async()=>{
 const s=base(),b=await binding(s);
 for(const denyAt of [1,3,4]){
  const f=fixture([s,s],{denyAt});await assert.rejects(()=>readAuthorizedWorldFrameMedia(b,center,f.read,f.authorize,f.bucket),/DENIED/);
  assert.equal(f.counts().gets,denyAt===1?0:1);
 }
});
test("PAP-2186 Wardrobe unpinned reader remains unchanged",async()=>{
 const s=base(),f=fixture([s,s]);
 const result=await readAuthorizedSelfLoadoutMedia("HAIR",async()=>(await f.read()).base,f.authorize,f.bucket);
 assert.equal(result.byteSize,bytes.length);assert.equal(f.counts().gets,1);
});
