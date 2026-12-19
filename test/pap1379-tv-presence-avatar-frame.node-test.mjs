import {test} from "node:test";
import assert from "node:assert/strict";
import {captureTvAvatarV2,readStableTvAvatarV2,readAuthorizedTvCloseEye} from "../src/modules/pinoria/application/pinoria-tv-avatar-v2.ts";
import {readTvPresenceAvatarFrame} from "../src/modules/pinoria/application/pinoria-tv-presence-avatar-frame.ts";
import {SELF_EQUIPMENT_SLOTS,SELF_COMPOSITE_LAYER_ORDER} from "../src/modules/pinoria/domain/pinoria-self-loadout-rules.ts";
const id=n=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
const center=id(1),self=id(2),source=id(3);
const item=(slot,n)=>({itemId:id(n),slot,displayName:slot,itemRevision:2,assetKey:"pinoria/item/uploads/private-"+n,assetSha256:"a".repeat(64),assetMimeType:"image/png",positionX:0.1,positionY:-0.1,scale:.5,rotationDegrees:null});
const state=()=>({selfId:self,selfVersion:3,version:2,setItemId:null,membershipRevision:null,members:[],ready:true,base:{selfId:self,version:4,ready:true,renderStack:[...SELF_COMPOSITE_LAYER_ORDER],slots:{...Object.fromEntries(SELF_EQUIPMENT_SLOTS.map(s=>[s,null])),HAIR:item("HAIR",4),FACE:item("FACE",5),OUTFIT:item("OUTFIT",6)}}});
const student={centerId:center,selfId:self,actorType:"LEARNER",sourceType:"STUDENT_VISIT",sourceId:source};
const staff={...student,actorType:"STAFF",sourceType:"TIMEKEEPING_SESSION"};
const snapshot=(s)=>({centerId:center,cursor:42,actors:[{pinoriaSelfId:self,actorType:s.actorType,character:null,characterId:null,sources:[{actorType:s.actorType,sourceType:s.sourceType,sourceId:source}]}]});
function port(s){let auth=0,reads=0,snaps=0;return {authorize:async(scope)=>{assert.deepEqual(scope,s);auth++},snapshot:async()=>{snaps++;return snapshot(s)},readSelf:async(a,b)=>{assert.equal(a,self);assert.equal(b,center);reads++;return state()},counts:()=>[auth,reads,snaps]}}
for(const s of [student,staff])test(s.actorType+" canonical Self frame with null legacy Character",async()=>{
 const p=port(s),frame=await readTvPresenceAvatarFrame(s,p);assert(frame);assert.deepEqual(frame.layers.map(l=>l.target.slot),["OUTFIT","HAIR","FACE"]);assert.equal(frame.layers[0].scale,.5);assert.deepEqual(p.counts(),[3,2,3]);assert(!JSON.stringify(frame).includes("private-"));assert(!JSON.stringify(frame).includes("assetSha256"));
});
test("wrong actor/source pair rejected before any authority or supplier read",async()=>{const p=port(student);assert.equal(await readTvPresenceAvatarFrame({...student,actorType:"STAFF"},p),null);assert.deepEqual(p.counts(),[0,0,0])});
test("wrong Center, wrong Self, absent or ambiguous source fail closed",async()=>{
 for(const change of [v=>v.centerId=id(99),v=>v.actors[0].pinoriaSelfId=id(99),v=>v.actors=[],v=>v.actors.push(v.actors[0]),v=>v.actors[0].sources[0].actorType="STAFF"]){
  const p=port(student);p.snapshot=async()=>{const v=snapshot(student);change(v);return v};assert.equal(await readTvPresenceAvatarFrame(student,p),null);assert.equal(p.counts()[1],0);
 }
});
test("departed source before final binding check fails closed",async()=>{const p=port(staff);let n=0;p.snapshot=async()=>++n===3?{...snapshot(staff),actors:[]}:snapshot(staff);assert.equal(await readTvPresenceAvatarFrame(staff,p),null);assert.equal(n,3)});
test("foreign Self supplier state and loadout revision drift fail closed",async()=>{const p=port(student);p.readSelf=async()=>({...state(),selfId:id(99)});assert.equal(await readTvPresenceAvatarFrame(student,p),null);let n=0;p.readSelf=async()=>{const v=state();v.base.version+=n++;return v};assert.equal(await readTvPresenceAvatarFrame(student,p),null)});
test("mandatory base slots and readiness enforced",async()=>{const p=port(student);p.readSelf=async()=>{const s=state();s.base.slots.FACE=null;return s};assert.equal(await readTvPresenceAvatarFrame(student,p),null);p.readSelf=async()=>({...state(),ready:false});assert.equal(await readTvPresenceAvatarFrame(student,p),null)});
test("active Set takes precedence and is not mixed with Starter base",async()=>{const p=port(student);p.readSelf=async()=>({...state(),setItemId:id(7),membershipRevision:8,members:[item("HAIR",8),item("FACE",9),item("OUTFIT",10)]});const f=await readTvPresenceAvatarFrame(student,p);assert(f);assert(f.layers.every(l=>l.target.kind==="setMember"));assert.deepEqual(f.layers.map(l=>l.target.itemId),[id(10),id(8),id(9)])});
test("rechecked permission denial propagates; no frame returned",async()=>{const p=port(staff);let n=0;p.authorize=async()=>{if(++n===3)throw Error("DENIED")};await assert.rejects(()=>readTvPresenceAvatarFrame(staff,p),/DENIED/)});

const closeEye={key:"pinoria/item/uploads/"+"b".repeat(64)+".png",sha256:"c".repeat(64),mimeType:"image/png",byteSize:1};
const published=(w,eye=closeEye)=>({id:w.itemId,status:"PUBLISHED",type:"WEARABLE",slot:"FACE",asset:{key:w.assetKey,sha256:w.assetSha256,mimeType:w.assetMimeType},closeEyeAsset:eye,pendingDraft:{closeEyeAsset:{...closeEye,sha256:"d".repeat(64)}}});
test("PAP-2936 uses current published alternate only when exact frozen Default matches",async()=>{
 const s=state(),w=s.base.slots.FACE;const c=await captureTvAvatarV2(s,center,async()=>published(w));assert(c);assert.deepEqual(c.closeEye,closeEye);assert.notEqual(c.fingerprint,c.frame.fingerprint);
 const p=await captureTvAvatarV2(s,center,async()=>({...published(w),pendingDraft:{closeEyeAsset:null}}));assert.equal(p.fingerprint,c.fingerprint);
 const clear=await captureTvAvatarV2(s,center,async()=>published(w,null));assert(clear);assert.equal(clear.closeEye,null);assert.notEqual(clear.fingerprint,c.fingerprint);assert.equal(clear.frame.fingerprint,c.frame.fingerprint);
 for(const bad of [{...published(w),status:"DRAFT"},{...published(w),asset:{...published(w).asset,key:"changed"}},{...published(w),id:id(99)}]){const v=await captureTvAvatarV2(s,center,async()=>bad);assert(v);assert.equal(v.closeEye,null);}
 const active={...s,setItemId:id(7),membershipRevision:8,members:[item("HAIR",8),item("FACE",9),item("OUTFIT",10)]};const v=await captureTvAvatarV2(active,center,async(idValue)=>{assert.equal(idValue,id(9));return published(active.members[1]);});assert(v.closeEye);assert(v.frame.layers.every(l=>l.target.kind==="setMember"));
 let n=0;assert.equal(await readStableTvAvatarV2(async()=>++n===1?c:clear),null);
});
test("PAP-2936 alternate R2 provenance, exact hash, final binding and permission",async()=>{
 const s=state(),w=s.base.slots.FACE,bytes=new Uint8Array([7]),sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
 const c=await captureTvAvatarV2(s,center,async()=>published(w,{...closeEye,sha256:sha}));assert(c.closeEye);let auth=0,reads=0,bucketCalls=0;
 const bucket={get:async k=>{bucketCalls++;assert.equal(k,closeEye.key);return {size:1,httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-ITEM/V1",contentSha256:sha},arrayBuffer:async()=>bytes.buffer};}};
 const result=await readAuthorizedTvCloseEye(c,async()=>{reads++;return c;},async()=>{auth++},bucket);assert.equal(result.bytesBase64,"Bw==");assert.deepEqual([auth,reads,bucketCalls],[2,2,1]);
 await assert.rejects(()=>readAuthorizedTvCloseEye(c,async()=>null,async()=>{},bucket),/unavailable/);assert.equal(bucketCalls,1);
 let n=0;await assert.rejects(()=>readAuthorizedTvCloseEye(c,async()=>++n===1?c:null,async()=>{},bucket),/unavailable/);
 await assert.rejects(()=>readAuthorizedTvCloseEye(c,async()=>c,async()=>{}, {get:async()=>({...await bucket.get(closeEye.key),arrayBuffer:async()=>new Uint8Array([8]).buffer})}),/unavailable/);
 let a=0;await assert.rejects(()=>readAuthorizedTvCloseEye(c,async()=>c,async()=>{if(++a===2)throw Error("DENIED")},bucket),/DENIED/);
});
