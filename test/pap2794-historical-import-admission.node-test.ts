import assert from "node:assert/strict";
import {describe,it} from "node:test";
import {admitHistoricalImportSourceDraft,historicalManifestDigest,type HistoricalImportManifest,type HistoricalImportSource} from "../ops/pap2794-historical-import-admission-draft";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createRequestContext,type RequestContext} from "../src/app/request-context";
import type {AccessPrincipal,AccessResourceContext} from "../src/modules/access-control/domain/types";

const clock=()=>new Date("2026-12-15T09:00:00Z");
function fixture(){
 const actorId=createCanonicalId<"access_user">(),centerId=createCanonicalId<"center">(),pathProgramId=createCanonicalId<"path_program">();
 const principal:AccessPrincipal={userId:actorId,staffMemberId:null,externalProvider:"cloudflare_access",externalSubject:"local-synthetic",email:"synthetic@pino.invalid"};
 const context:RequestContext={...createRequestContext("development"),actor:{actorType:"user",actorId,subject:principal.externalSubject}};
 const row:HistoricalImportSource={sourceKey:"123456789abc4def8123456789abcdef",centerId,pathProgramId,studentProfileId:createCanonicalId<"student_profile">(),contractualStartsOn:"2026-11-01",contractualEndsOn:"2027-02-01",serviceStartsOn:"2026-11-01",cadence:2,commercialReference:"legacy:source",sourceNote:"  Original note\nLine 2  ",sourceBillReference:"legacy-bill-only",sourceDigest:"a".repeat(64),intent:"ACTIVE_VERIFIED_CONTRACT"};
 const manifest:HistoricalImportManifest={approvalReference:"LOCAL_SYNTHETIC_ONLY",actorId,centerId,entries:[row]};
 const calls:Array<{name:string;resource?:AccessResourceContext}>=[];
 let founder=true,blockedPermission="";
 const access={
 hasFounderCenterAuthority:(_p:AccessPrincipal,c:typeof centerId)=>{calls.push({name:"founder",resource:{centerId:c}});return Promise.resolve(founder);},
 authorizeSurface:(_p:AccessPrincipal,_s:string,r:AccessResourceContext)=>{calls.push({name:"BO",resource:r});return Promise.resolve();},
 authorize:(_p:AccessPrincipal,permission:string,r:AccessResourceContext)=>{calls.push({name:permission,resource:r});return permission===blockedPermission?Promise.reject(new Error("native deny")):Promise.resolve();}
 };
 return {actorId,centerId,pathProgramId,principal,context,row,manifest,calls,access,setFounder:(v:boolean)=>{founder=v;},block:(p:string)=>{blockedPermission=p;}};
}
void describe("PAP-2794 historical import trusted source admission draft",()=>{
 void it("admits exact manifest through scoped Founder and BO authorities; preserves Note and Bill evidence",async()=>{
  const f=fixture(),digest=await historicalManifestDigest(f.manifest);
  const admitted=await admitHistoricalImportSourceDraft(f.context,f.access,f.principal,f.centerId,f.row.sourceKey,f.manifest,digest,clock);
  assert.equal(admitted.sourceNote,f.row.sourceNote);assert.equal(admitted.sourceBillReference,f.row.sourceBillReference);
  assert.equal(admitted.asOfLocalDate,"2026-12-15");assert.equal(admitted.manifestDigest,digest);
  assert.deepEqual(f.calls,[{name:"founder",resource:{centerId:f.centerId}},{name:"BO",resource:{centerId:f.centerId,pathId:f.pathProgramId}},{name:"student.profile.view",resource:{centerId:f.centerId}},{name:"membership.subscription.view",resource:{centerId:f.centerId,pathId:f.pathProgramId}},{name:"membership.subscription.manage",resource:{centerId:f.centerId,pathId:f.pathProgramId}}]);
 });
 void it("rejects unknown source, changed Note, altered Center and actor, Production and unapproved manifest",async()=>{
  const f=fixture(),digest=await historicalManifestDigest(f.manifest);
  for(const [context,center,key,manifest] of [
   [f.context,f.centerId,"f".repeat(32),f.manifest],
   [f.context,f.centerId,f.row.sourceKey,{...f.manifest,entries:[{...f.row,sourceNote:"changed"}]}],
   [f.context,createCanonicalId<"center">(),f.row.sourceKey,f.manifest],
   [f.context,f.centerId,f.row.sourceKey,{...f.manifest,actorId:createCanonicalId<"access_user">()}],
   [{...f.context,environment:"production" as const},f.centerId,f.row.sourceKey,f.manifest],
   [{...f.context,actor:{actorType:"public_anonymous" as const}},f.centerId,f.row.sourceKey,f.manifest]
  ] as const)await assert.rejects(admitHistoricalImportSourceDraft(context,f.access,f.principal,center,key,manifest,digest,clock),{httpStatus:403});
  assert.equal(f.calls.length,0);
 });
 void it("rejects expired, future-start, impossible date, fake bill reference, and duplicate sources",async()=>{
  const f=fixture();
  for(const [row,code] of [[{...f.row,contractualEndsOn:"2026-12-14"},409],[{...f.row,serviceStartsOn:"2026-12-16"},409],[{...f.row,contractualStartsOn:"2026-11-31"},400],[{...f.row,commercialReference:"bill:fake"},400]] as const){
   const manifest={...f.manifest,entries:[row]};
   await assert.rejects(admitHistoricalImportSourceDraft(f.context,f.access,f.principal,f.centerId,f.row.sourceKey,manifest,await historicalManifestDigest(manifest),clock),{httpStatus:code});
  }
  const duplicate={...f.manifest,entries:[f.row,f.row]};
  await assert.rejects(admitHistoricalImportSourceDraft(f.context,f.access,f.principal,f.centerId,f.row.sourceKey,duplicate,await historicalManifestDigest(duplicate),clock),{httpStatus:400});
  assert.equal(f.calls.length,0);
 });
 void it("cannot substitute a Manager or missing scoped permission for native batch approval",async()=>{
  const f=fixture(),digest=await historicalManifestDigest(f.manifest);
  f.setFounder(false);
  await assert.rejects(admitHistoricalImportSourceDraft(f.context,f.access,f.principal,f.centerId,f.row.sourceKey,f.manifest,digest,clock),{httpStatus:403});
  assert.equal(f.calls.length,1);
  f.setFounder(true);f.block("membership.subscription.manage");
  await assert.rejects(admitHistoricalImportSourceDraft(f.context,f.access,f.principal,f.centerId,f.row.sourceKey,f.manifest,digest,clock),/native deny/);
 });
});
