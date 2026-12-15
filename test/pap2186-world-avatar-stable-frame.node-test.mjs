import {test} from "node:test";
import assert from "node:assert/strict";
import {readStableWorldFrame} from "../src/modules/pinoria/application/world-avatar-stable-frame.ts";
import {SELF_EQUIPMENT_SLOTS,SELF_COMPOSITE_LAYER_ORDER} from "../src/modules/pinoria/domain/pinoria-self-loadout-rules.ts";
const id=n=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
const center=id(1),self=id(2),set=id(5);
const item=(slot,n)=>({itemId:id(n),slot,displayName:"Synthetic "+slot,itemRevision:1,assetKey:"private-key-"+n,assetSha256:"a".repeat(64),assetMimeType:"image/png",positionX:0,positionY:0,scale:1,rotationDegrees:null});
const base=()=>({selfId:self,selfVersion:3,version:2,setItemId:null,membershipRevision:null,members:[],ready:true,base:{selfId:self,version:4,ready:true,renderStack:[...SELF_COMPOSITE_LAYER_ORDER],slots:{...Object.fromEntries(SELF_EQUIPMENT_SLOTS.map(s=>[s,null])),HAIR:item("HAIR",3),OUTFIT:item("OUTFIT",4)}}});
const active=()=>({...base(),setItemId:set,membershipRevision:7,members:[item("HAIR",3),item("OUTFIT",4)]});
const pair=(a,b)=>{let calls=0;return {read:async()=>++calls===1?a:b,count:()=>calls}};
test("PAP-2186 stable descriptor uses canonical layer order and no private metadata",async()=>{
 const q=pair(base(),base());const frame=await readStableWorldFrame(q.read,center);
 assert.equal(q.count(),2);assert(frame);assert.deepEqual(frame.layers.map(l=>l.target.slot),["OUTFIT","HAIR"]);assert(frame.layers.every(l=>l.target.kind==="slot"));
 assert(!JSON.stringify(frame).includes("private-key"));assert(!JSON.stringify(frame).includes("assetSha256"));assert(Object.isFrozen(frame));assert(Object.isFrozen(frame.layers));assert(Object.isFrozen(frame.layers[0].target));
});
test("PAP-2186 active Set masks base and preserves canonical member indices",async()=>{
 const q=pair(active(),active());const f=await readStableWorldFrame(q.read,center);
 assert(f);assert.deepEqual(f.layers.map(l=>[l.target.kind,l.target.index,l.target.slot]),[["setMember",1,"OUTFIT"],["setMember",0,"HAIR"]]);
});
test("PAP-2186 revision drift during two supplier reads rejects frame",async()=>{
 const a=base(),b=base();b.base.version++;
 assert.equal(await readStableWorldFrame(pair(a,b).read,center),null);
 assert.equal(await readStableWorldFrame(pair(a,active()).read,center),null);
});
test("PAP-2186 same-revision asset, member order and transform drift reject",async()=>{
 for(const mutate of [b=>b.base.slots.HAIR.assetSha256="b".repeat(64),b=>b.base.slots.HAIR.assetKey="other-private",b=>b.base.slots.HAIR.scale=2,b=>b.base.slots.HAIR.itemRevision=2,b=>b.ready=false]){
  const a=base(),b=base();mutate(b);assert.equal(await readStableWorldFrame(pair(a,b).read,center),null);
 }
 const a=active(),b=active();b.members.reverse();assert.equal(await readStableWorldFrame(pair(a,b).read,center),null);
});
test("PAP-2186 masked base changes cannot combine with prior Set descriptor",async()=>{
 const a=active(),b=active();b.base.slots.HAIR.positionX=1;assert.equal(await readStableWorldFrame(pair(a,b).read,center),null);
});
test("PAP-2186 invalid snapshot stops before second read",async()=>{
 for(const mutate of [a=>a.base.slots.HAIR.assetMimeType="text/plain",a=>a.base.slots.HAIR.assetSha256="bad",a=>a.base.slots.HAIR.scale=NaN,a=>a.base.renderStack.reverse()]){
  const a=base();mutate(a);const q=pair(a,base());assert.equal(await readStableWorldFrame(q.read,center),null);assert.equal(q.count(),1);
 }
});
test("PAP-2186 authority denial on re-read propagates, never emits first frame",async()=>{
 let n=0;await assert.rejects(()=>readStableWorldFrame(async()=>{if(++n===2)throw Error("DENIED");return base()},center),/DENIED/);
});
