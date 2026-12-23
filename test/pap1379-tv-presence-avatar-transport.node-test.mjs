import {test} from "node:test";
import assert from "node:assert/strict";
import {parseTvPresenceAvatar,dispatchTvPresenceAvatar,TV_AVATAR_FRAME,TV_AVATAR_MEDIA,TV_AVATAR_FRAME_V2,TV_AVATAR_MEDIA_V2} from "../src/transport/tos/tos-tv-presence-avatar.ts";
const C="01a208c1-8909-7aee-891b-109558e986f9",id=n=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
const body={centerId:C,policyRef:"tvp2-house-ambient-"+C,selfId:id(2),actorType:"LEARNER",sourceType:"STUDENT_VISIT",sourceId:id(3)};
const req=(b=body,path=TV_AVATAR_FRAME,method="GET")=>({path,method,body:b});
test("bounded Cần Thơ frame for both source types",()=>{
 assert.equal(parseTvPresenceAvatar(req()).scope.actorType,"LEARNER");
 assert.equal(parseTvPresenceAvatar(req({...body,actorType:"STAFF",sourceType:"TIMEKEEPING_SESSION"})).scope.actorType,"STAFF");
 assert.equal(parseTvPresenceAvatar(req(body,"unknown")),null);
});
test("strict media one exact slot and fingerprint, no item key or arbitrary target",()=>{
 const b={...body,slot:"OUTFIT",fingerprint:"a".repeat(64)};
 assert.deepEqual(parseTvPresenceAvatar(req(b,TV_AVATAR_MEDIA)).media,{slot:"OUTFIT",fingerprint:"a".repeat(64)});
 for(const q of [{...b,assetKey:"private"},{...b,itemId:id(9)},{...b,fingerprint:"bad"},{...b,slot:"CHAR_BASE"}])assert.throws(()=>parseTvPresenceAvatar(req(q,TV_AVATAR_MEDIA)));
});
test("wrong Center, mismatched policy, source type and mutation fail closed",()=>{
 const other={...body,centerId:id(9),policyRef:"tvp2-house-ambient-"+id(9)};
 for(const path of [TV_AVATAR_FRAME,TV_AVATAR_FRAME_V2])assert.equal(parseTvPresenceAvatar(req(other,path)).scope.centerId,id(9));
 for(const q of [{...body,policyRef:"tvp2-house-ambient-"+id(9)},{...body,actorType:"STAFF"},{...body,selfId:"bad"}])assert.throws(()=>parseTvPresenceAvatar(req(q)));
 assert.throws(()=>parseTvPresenceAvatar(req(body,TV_AVATAR_FRAME,"POST")));
});
test("non-staging, non-Staff and support denied before database or media",async()=>{
 const db=new Proxy({},{get(){throw Error("UNEXPECTED DB")}}),access=new Proxy({},{get(){throw Error("UNEXPECTED ACCESS")}}),p={userId:id(5),staffMemberId:id(6),externalProvider:"local_password"};
 const context={environment:"staging",actor:{actorType:"user",actorId:p.userId}};
 for(const [env,ctx,principal] of [[{APP_ENV:"production",DB:db},context,p],[{APP_ENV:"staging",DB:db},context,{...p,staffMemberId:null}],[{APP_ENV:"staging",DB:db},context,{...p,externalProvider:"support"}],[{APP_ENV:"staging",DB:db},{...context,actor:{...context.actor,support:true}},p]])await assert.rejects(()=>dispatchTvPresenceAvatar(env,ctx,access,principal,req()),/denied/);
});

test("PAP-2936 v2 explicit and FACE-only alternate; v1 still rejects variant",()=>{
 const base={...body,slot:"FACE",fingerprint:"a".repeat(64)};
 assert.equal(parseTvPresenceAvatar(req(body,TV_AVATAR_FRAME_V2)).version,2);
 assert.deepEqual(parseTvPresenceAvatar(req({...base,variant:"CLOSE_EYE"},TV_AVATAR_MEDIA_V2)).media,{slot:"FACE",fingerprint:"a".repeat(64),variant:"CLOSE_EYE"});
 assert.throws(()=>parseTvPresenceAvatar(req({...base,variant:"CLOSE_EYE"},TV_AVATAR_MEDIA)));
 assert.throws(()=>parseTvPresenceAvatar(req(base,TV_AVATAR_MEDIA_V2)));
 for(const q of [{...base,variant:"CLOSE_EYE",slot:"HAIR"},{...base,variant:"DEFAULT",assetKey:"private"},{...base,variant:"bogus"}])assert.throws(()=>parseTvPresenceAvatar(req(q,TV_AVATAR_MEDIA_V2)));
 assert.throws(()=>parseTvPresenceAvatar(req(body,TV_AVATAR_FRAME_V2,"POST")));
});

test("PAP-2974 front and rear media are scoped to HEADWEAR v2 only",()=>{
 for(const variant of ["HEAD_FRONT","HEAD_BACK"]){
  const q={...body,slot:"HEADWEAR",fingerprint:"a".repeat(64),variant};
  assert.deepEqual(parseTvPresenceAvatar(req(q,TV_AVATAR_MEDIA_V2)).media,{slot:q.slot,fingerprint:q.fingerprint,variant});
  assert.throws(()=>parseTvPresenceAvatar(req({...q,slot:"FACE"},TV_AVATAR_MEDIA_V2)));
  assert.throws(()=>parseTvPresenceAvatar(req({...q,assetKey:"private"},TV_AVATAR_MEDIA_V2)));
  assert.throws(()=>parseTvPresenceAvatar(req(q,TV_AVATAR_MEDIA)));
 }
});
