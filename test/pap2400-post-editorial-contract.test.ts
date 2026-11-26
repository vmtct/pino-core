import { describe, expect, it } from "vitest";
import { planEditorialTransition, type EditorialScope, type EditorialState, type EditorialSubmission, type EditorialReview } from "../src/modules/piner-post/application/post-editorial-contract";
const id=(n:number)=>"018f0000-0000-7000-8000-"+String(n).padStart(12,"0");
const scope:EditorialScope={postId:id(1),personId:id(2),centerId:id(3),studentId:id(4),programKey:"AFTERSCHOOL"};
const pending:EditorialState={scope,status:"PENDING_APPROVAL",version:5,submittedVersion:5,publishedVersion:null};
const media=[{attachmentId:id(5),attachmentVersion:2,mediaAssetId:id(6)},{attachmentId:id(7),attachmentVersion:3,mediaAssetId:id(8)}] as const;
const submitted:EditorialSubmission={scope,submittedVersion:5,media};
const reviewed:EditorialReview={scope,submittedVersion:5,caption:"Reviewed caption",media:[media[1],media[0]]};
describe("PAP-2400 unmounted editorial lifecycle",()=>{
 it("binds publication to immutable submitted scope, version and reviewed order",()=>{
  const p=planEditorialTransition(pending,{action:"PUBLISH",expectedVersion:5},submitted,reviewed);
  expect(p?.status).toBe("PUBLISHED");expect(p?.publication?.publishedVersion).toBe(6);
  expect(p?.publication?.media).toEqual(reviewed.media);expect(Object.isFrozen(p?.publication?.media)).toBe(true);
 });
 it("returns only pending with an explicit reason",()=>{
  expect(planEditorialTransition(pending,{action:"RETURN",expectedVersion:5,returnReason:" fix "}))
    .toEqual({status:"DRAFT",version:6,returnReason:"fix",publication:null});
  expect(planEditorialTransition(pending,{action:"RETURN",expectedVersion:5,returnReason:" "})).toBeNull();
 });
 it("rejects stale CAS and draft publish",()=>{
  expect(planEditorialTransition(pending,{action:"PUBLISH",expectedVersion:4},submitted,reviewed)).toBeNull();
  expect(planEditorialTransition({...pending,status:"DRAFT"},{action:"PUBLISH",expectedVersion:5},submitted,reviewed)).toBeNull();
 });
 it("rejects cross-scope and mismatched submission version",()=>{
  for(const field of ["postId","personId","centerId","studentId"] as const)
   expect(planEditorialTransition(pending,{action:"PUBLISH",expectedVersion:5},submitted,{...reviewed,scope:{...scope,[field]:id(99)}})).toBeNull();
  expect(planEditorialTransition(pending,{action:"PUBLISH",expectedVersion:5},{...submitted,submittedVersion:4},reviewed)).toBeNull();
 });
 it("rejects foreign, stale, duplicate and empty media selections",()=>{
  for(const bad of [[{...media[0],attachmentId:id(99)}],[{...media[0],attachmentVersion:1}],[{...media[0],mediaAssetId:id(99)}],[media[0],media[0]],[]])
   expect(planEditorialTransition(pending,{action:"PUBLISH",expectedVersion:5},submitted,{...reviewed,media:bad})).toBeNull();
 });
 it("hides without requiring readable media and republishes a new version only from hidden",()=>{
  const pub:EditorialState={...pending,status:"PUBLISHED",version:6,publishedVersion:6};
  expect(planEditorialTransition(pub,{action:"HIDE",expectedVersion:6})).toEqual({status:"HIDDEN",version:7,returnReason:null,publication:null});
  const hidden:EditorialState={...pub,status:"HIDDEN",version:7};
  expect(planEditorialTransition(hidden,{action:"REPUBLISH",expectedVersion:7},submitted,reviewed)?.publication?.publishedVersion).toBe(8);
  expect(planEditorialTransition(pub,{action:"REPUBLISH",expectedVersion:6},submitted,reviewed)).toBeNull();
  expect(planEditorialTransition(hidden,{action:"PUBLISH",expectedVersion:7},submitted,reviewed)).toBeNull();
 });
 it("validates MyTime scope without borrowing Student identity",()=>{
  const guest:EditorialScope={...scope,programKey:"MYTIME",studentId:null};
  expect(planEditorialTransition({...pending,scope:guest},{action:"PUBLISH",expectedVersion:5},{...submitted,scope:guest},{...reviewed,scope:guest})?.status).toBe("PUBLISHED");
  expect(planEditorialTransition({...pending,scope:{...guest,studentId:id(4)}},{action:"PUBLISH",expectedVersion:5},submitted,reviewed)).toBeNull();
 });
 it("rejects inconsistent version and invalid caption",()=>{
  expect(planEditorialTransition({...pending,version:Number.MAX_SAFE_INTEGER},{action:"RETURN",expectedVersion:Number.MAX_SAFE_INTEGER,returnReason:"x"})).toBeNull();
  expect(planEditorialTransition(pending,{action:"PUBLISH",expectedVersion:5},submitted,{...reviewed,caption:" "})).toBeNull();
  expect(planEditorialTransition({...pending,status:"PUBLISHED",version:6,publishedVersion:5},{action:"HIDE",expectedVersion:6})).toBeNull();
 });
});
