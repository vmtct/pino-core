/** PAP-2472: transport contract, fictional principals and ports only. */
import {test} from "node:test";
import assert from "node:assert/strict";
import type {RequestContext} from "../src/app/request-context";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import type {BoDirectPublicationService} from "../src/modules/piner-post/application/bo-direct-publication-service";
import type {BoEditorialProjectionService} from "../src/modules/piner-post/application/bo-editorial-projection-service";
import type {BoAccessRequest} from "../src/transport/bo/bo-transport";
import {BoDirectPublicationBoundary} from "../src/transport/bo/bo-direct-publication-boundary";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";

const id=(n:number)=>"018f0000-0000-7000-8000-"+String(n).padStart(12,"0");
const principal:AccessPrincipal={userId:parseCanonicalId<"access_user">(id(1)),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic",email:"qa@example.invalid"};
const ctx:RequestContext={requestId:parseCanonicalId<"request">(id(2)),environment:"staging",actor:{actorType:"user",actorId:principal.userId,subject:principal.externalSubject}};
const postId=id(3),centerId=id(4),attachmentIds=[id(5),id(6)],key="synthetic-publish-123";
const path=(action:string)=>"learning/piner-posts/"+postId+"/"+action+"?centerId="+centerId;
const publish:BoAccessRequest={method:"POST",path:path("publish"),resource:{centerId},body:{expectedVersion:8,attachmentIds},idempotencyKey:key};
const read:BoAccessRequest={method:"GET",path:path("editorial-state"),resource:{centerId}};
const receipt={action:"DIRECT_PUBLISH" as const,postId,centerId,submittedVersion:9,committedVersion:10,replayed:false};
const projection={status:"HIDDEN" as const,editorialVersion:11,submittedVersion:9,returnReason:null};
type Execute=BoDirectPublicationService["execute"];
type Read=BoEditorialProjectionService["read"];
function fixture(overrides:{execute?:Execute;read?:Read}={}){
 const calls:unknown[][]=[];
 const execute:Execute=(...args)=>{calls.push(["publish",...args]);return overrides.execute?overrides.execute(...args):Promise.resolve(receipt);};
 const get:Read=(...args)=>{calls.push(["read",...args]);return overrides.read?overrides.read(...args):Promise.resolve(projection);};
 return {boundary:new BoDirectPublicationBoundary({execute},{read:get}),calls};
}
const status=(code:number)=>(error:unknown)=>(error as {httpStatus?:number}).httpStatus===code;
void test("PAP-2472 exact publish scope and ordered immutable input, distinct versions",async()=>{
 const h=fixture();
 assert.deepEqual(await h.boundary.dispatch(ctx,principal,publish),{status:200,body:{data:receipt}});
 assert.deepEqual(h.calls,[["publish",ctx,principal,{postId,centerId,expectedVersion:8,attachmentIds,idempotencyKey:key}]]);
 const command=h.calls[0]![3] as {attachmentIds:unknown};
 assert.ok(Object.isFrozen(command)&&Object.isFrozen(command.attachmentIds));
});
void test("PAP-2472 original replay receipt is not current visibility; read is separate",async()=>{
 const h=fixture({execute:()=>Promise.resolve({...receipt,replayed:true})});
 const result=await h.boundary.dispatch(ctx,principal,publish);
 assert.deepEqual(result.body.data,{...receipt,replayed:true});
 assert.equal("status" in result.body.data,false);
 assert.deepEqual(await h.boundary.dispatch(ctx,principal,read),{status:200,body:{data:projection}});
 assert.deepEqual(h.calls[1],["read",ctx,principal,centerId,postId]);
});
void test("PAP-2472 malformed, aliased or duplicate query and wrong method do not dispatch",async()=>{
 const h=fixture();
 for(const p of [publish.path+"&centerId="+centerId,publish.path+"&x=1",publish.path+"#x","/"+publish.path.replace("/publish","/submit"),publish.path.replace(centerId,"%20"+centerId),publish.path.replace(postId,postId.toUpperCase().replace("0000","ABCD")),publish.path.replace("/publish","/publish/")]){
  await assert.rejects(h.boundary.dispatch(ctx,principal,{...publish,path:p}),status(400));
 }
 await assert.rejects(h.boundary.dispatch(ctx,principal,{...publish,method:"GET"}),status(405));
 await assert.rejects(h.boundary.dispatch(ctx,principal,{...read,method:"POST"}),status(405));
 assert.deepEqual(h.calls,[]);
});
void test("PAP-2472 client authority, storage metadata, stale shape and incomplete media rejected",async()=>{
 const h=fixture();
 for(const body of [null,[],{}, {expectedVersion:8,attachmentIds,actorId:id(1)}, {expectedVersion:8,attachmentIds,objectKey:"private"}, {expectedVersion:8,attachmentIds,centerId}, {expectedVersion:8,attachmentIds:[]},{expectedVersion:8,attachmentIds:[id(5),id(5)]},{expectedVersion:8,attachmentIds:["not-id"]},{expectedVersion:8,attachmentIds:Array.from({length:6},(_,i)=>id(10+i))},{expectedVersion:0,attachmentIds},{expectedVersion:Number.MAX_SAFE_INTEGER,attachmentIds},{expectedVersion:"8",attachmentIds}]){
  await assert.rejects(h.boundary.dispatch(ctx,principal,{...publish,body}),status(400));
 }
 const missingKey={...publish}; delete missingKey.idempotencyKey; await assert.rejects(h.boundary.dispatch(ctx,principal,missingKey),status(400));
 for(const idempotencyKey of ["short","bad key with space"])await assert.rejects(h.boundary.dispatch(ctx,principal,{...publish,idempotencyKey}),status(400));
 await assert.rejects(h.boundary.dispatch(ctx,principal,{...read,body:{expectedVersion:8}}),status(400));
 await assert.rejects(h.boundary.dispatch(ctx,principal,{...read,idempotencyKey:key}),status(400));
 assert.deepEqual(h.calls,[]);
});
void test("PAP-2472 wrong actor, unsupported environment and conflicting selected Center denied",async()=>{
 const h=fixture();
 for(const context of [{...ctx,environment:"production" as const},{requestId:ctx.requestId,environment:ctx.environment},{...ctx,actor:{actorType:"user" as const,actorId:parseCanonicalId<"access_user">(id(9)),subject:principal.externalSubject}},{...ctx,actor:{actorType:"user" as const,actorId:principal.userId,subject:"other"}}]){
  await assert.rejects(h.boundary.dispatch(context,principal,publish),status(403));
 }
 await assert.rejects(h.boundary.dispatch(ctx,{...principal,externalProvider:"support"},read),status(403));
 await assert.rejects(h.boundary.dispatch(ctx,principal,{...publish,resource:{centerId:id(9)}}),status(403));
 await assert.rejects(h.boundary.dispatch(ctx,principal,{...read,resource:{centerId,pathId:id(9)}}),status(403));
 assert.deepEqual(h.calls,[]);
});
void test("PAP-2472 domain denial propagates, no fallback or automatic retry",async()=>{
 const h=fixture({execute:()=>Promise.reject(new Error("current authority denied")),read:()=>Promise.reject(new Error("record denied"))});
 await assert.rejects(h.boundary.dispatch(ctx,principal,publish),/current authority denied/);
 await assert.rejects(h.boundary.dispatch(ctx,principal,read),/record denied/);
 assert.equal(h.calls.length,2);
});
void test("PAP-2472 wrong or ambiguous receipt rejected, response excludes extra storage fields",async()=>{
 for(const bad of [{...receipt,centerId:id(9)},{...receipt,postId:id(9)},{...receipt,submittedVersion:10},{...receipt,committedVersion:9}]){
  const h=fixture({execute:()=>Promise.resolve(bad)});
  await assert.rejects(h.boundary.dispatch(ctx,principal,publish),status(409));assert.equal(h.calls.length,1);
 }
 const h=fixture({execute:()=>Promise.resolve({...receipt,objectKey:"synthetic-private"}),read:()=>Promise.resolve({...projection,storageKey:"synthetic-private"})});
 assert.deepEqual(await h.boundary.dispatch(ctx,principal,publish),{status:200,body:{data:receipt}});
 assert.deepEqual(await h.boundary.dispatch(ctx,principal,read),{status:200,body:{data:projection}});
});

import {dispatchBoPostDraft} from "../src/transport/bo/piner-post-draft-transport";
void test("PAP-2472 BO dispatcher validates scope and method before storage access",async()=>{
 const env={MEMBER_MEDIA:{},MEMBER_MEDIA_BUCKET_IDENTITY:"synthetic",DB:{}} as unknown as Parameters<typeof dispatchBoPostDraft>[0];
 const call=(r:BoAccessRequest)=>dispatchBoPostDraft(env,ctx,{} as Parameters<typeof dispatchBoPostDraft>[2],principal,r);
 await assert.rejects(call({...publish,resource:{centerId:id(99)}}),status(403));
 await assert.rejects(call({...publish,method:"GET"}),status(405));
 await assert.rejects(call({...read,method:"POST"}),status(405));
});
