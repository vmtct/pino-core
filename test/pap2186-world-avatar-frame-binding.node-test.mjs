import {test} from "node:test";
import assert from "node:assert/strict";
import {captureWorldFrameRevision,sameWorldFrameRevision,matchesWorldFrameMedia} from "../src/modules/pinoria/application/world-avatar-frame-binding.ts";
import {SELF_EQUIPMENT_SLOTS} from "../src/modules/pinoria/domain/pinoria-self-loadout-rules.ts";
const id=n=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
const center=id(1),self=id(2),hair=id(3),face=id(4),set=id(5),other=id(6);
const slotTarget={kind:"slot",slot:"HAIR",itemId:hair};
const memberTarget={kind:"setMember",index:0,slot:"HAIR",itemId:hair};
const base=()=>({selfId:self,selfVersion:3,version:2,setItemId:null,membershipRevision:null,members:[],base:{selfId:self,version:4,slots:{...Object.fromEntries(SELF_EQUIPMENT_SLOTS.map(s=>[s,null])),HAIR:{slot:"HAIR",itemId:hair,assetKey:"private-test-key",assetSha256:"private-test-hash"}}}});
const active=()=>({...base(),setItemId:set,membershipRevision:7,members:[{slot:"HAIR",itemId:hair,assetKey:"private-test-key"},{slot:"FACE",itemId:face}]});
test("PAP-2186 frame binding exposes only identity and revisions",()=>{
 const s=base(),r=captureWorldFrameRevision(s,center);
 assert.deepEqual(r,{selfId:self,centerId:center,selfVersion:3,loadoutVersion:4,setVersion:2,setItemId:null,membershipRevision:null});
 assert(Object.isFrozen(r));assert(!JSON.stringify(r).includes("private"));assert(sameWorldFrameRevision(r,captureWorldFrameRevision(s,center)));
});
test("PAP-2186 base slot exact identity and no Set member access",()=>{
 const s=base(),r=captureWorldFrameRevision(s,center);
 assert(matchesWorldFrameMedia(s,center,r,slotTarget));
 assert(!matchesWorldFrameMedia(s,center,r,{...slotTarget,itemId:other}));
 assert(!matchesWorldFrameMedia(s,center,r,{...slotTarget,slot:"FACE"}));
 assert(!matchesWorldFrameMedia(s,center,r,memberTarget));
});
test("PAP-2186 active Set is opaque, exact member index slot and identity",()=>{
 const s=active(),r=captureWorldFrameRevision(s,center);
 assert(matchesWorldFrameMedia(s,center,r,memberTarget));
 assert(!matchesWorldFrameMedia(s,center,r,slotTarget));
 for(const target of [{...memberTarget,index:1},{...memberTarget,index:-1},{...memberTarget,index:0.5},{...memberTarget,index:8},{...memberTarget,slot:"FACE"},{...memberTarget,itemId:other}])assert(!matchesWorldFrameMedia(s,center,r,target));
});
test("PAP-2186 same Item after ABA loadout replacement is stale",()=>{
 const s=base(),r=captureWorldFrameRevision(s,center);
 assert(!matchesWorldFrameMedia({...s,base:{...s.base,version:6}},center,r,slotTarget));
});
test("PAP-2186 unrelated slot mutation invalidates whole frame",()=>{
 const s=base(),r=captureWorldFrameRevision(s,center);
 assert(!matchesWorldFrameMedia({...s,base:{...s.base,version:5,slots:{...s.base.slots,FACE:{slot:"FACE",itemId:face}}}},center,r,slotTarget));
});
test("PAP-2186 Set apply clear and reapply cannot mix frame revisions",()=>{
 const a=active(),r=captureWorldFrameRevision(a,center);
 assert(!matchesWorldFrameMedia({...base(),version:3},center,r,memberTarget));
 assert(!matchesWorldFrameMedia({...a,version:4},center,r,memberTarget));
 assert(!matchesWorldFrameMedia({...a,setItemId:other},center,r,memberTarget));
 assert(!matchesWorldFrameMedia({...a,membershipRevision:8},center,r,memberTarget));
});
test("PAP-2186 Center Self and eligibility version drift fail closed",()=>{
 const s=base(),r=captureWorldFrameRevision(s,center);
 assert(!matchesWorldFrameMedia(s,other,r,slotTarget));
 assert(!matchesWorldFrameMedia({...s,selfVersion:4},center,r,slotTarget));
 assert(!matchesWorldFrameMedia({...s,selfId:other,base:{...s.base,selfId:other}},center,r,slotTarget));
 assert.equal(captureWorldFrameRevision({...s,base:{...s.base,selfId:other}},center),null);
});
test("PAP-2186 malformed snapshots never produce binding",()=>{
 const s=base(),a=active();
 const cases=[{...s,selfVersion:0},{...s,version:-1},{...s,base:{...s.base,version:1.5}},{...s,membershipRevision:7},{...s,members:a.members},{...a,membershipRevision:null},{...a,members:[]},{...a,members:[a.members[0],a.members[0]]},{...a,members:[{...a.members[0],slot:"INVALID"}]},{...s,base:{...s.base,slots:{HAIR:s.base.slots.HAIR}}}];
 for(const x of cases)assert.equal(captureWorldFrameRevision(x,center),null);
});
test("PAP-2186 late revocation or replaced member rejects previously captured target",()=>{
 const s=active(),r=captureWorldFrameRevision(s,center);
 assert(matchesWorldFrameMedia(s,center,r,memberTarget));
 assert(!matchesWorldFrameMedia({...s,version:3,members:[{slot:"HAIR",itemId:other},s.members[1]]},center,r,memberTarget));
 assert(!matchesWorldFrameMedia({...s,members:[s.members[1],s.members[0]]},center,r,memberTarget));
});
