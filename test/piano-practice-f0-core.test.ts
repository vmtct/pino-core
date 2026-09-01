import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { PathProgramService } from "../src/modules/catalog/application/path-program-service";
import { PianoCatalogService } from "../src/modules/catalog/application/piano-catalog-service";
import { SpecialtyCatalogService } from "../src/modules/catalog/application/specialty-catalog-service";
import type { PianoContentAccessService } from "../src/modules/member-content/application/piano-content-access-service";
import { MediaAssetService } from "../src/modules/media/application/media-asset-service";
import { ProtectedMemberMediaUsabilityService } from "../src/modules/media/application/protected-member-media-usability-service";
import { PianoPracticeMemberService } from "../src/modules/piano-practice/application/piano-practice-member-service";
import { PracticePublicationCertificateService } from "../src/modules/piano-practice/application/practice-publication-certificate";
import { PianoPracticeService } from "../src/modules/piano-practice/application/piano-practice-service";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { dispatchPianoPracticeTransport } from "../src/transport/bo/piano-practice-transport";
import { memberPianoPractice } from "../src/transport/http/routes/member-piano-practice";

const db=env.DB,at="2026-08-31T13:40:00.000Z",context=()=>createRequestContext("development"),paths=new PathProgramService(db),catalog=new PianoCatalogService(db),specialties=new SpecialtyCatalogService(db),mediaAssets=new MediaAssetService(db);
const objects=new Map<string,{mimeType:string|null;byteSize:number|null;etag:string;version:string}>(),storageGet=vi.fn((key:string)=>Promise.resolve(objects.has(key)?{body:new ReadableStream(),...objects.get(key)!}:null));
const protectedMedia=new ProtectedMemberMediaUsabilityService(mediaAssets,{get:storageGet},"pino-member-media-test"),publication=new PracticePublicationCertificateService("test-practice-publication-key-v1-0123456789abcdef"),practice=new PianoPracticeService(db,()=>new Date(at),mediaAssets,protectedMedia,publication);
const allowedAccess:Pick<PianoContentAccessService,"resolvePianoContentAccess">={resolvePianoContentAccess:input=>Promise.resolve({studentProfileId:input.studentProfileId,pianoRepertoireItemId:input.pianoRepertoireItemId,state:"FULL",capabilities:{VIEW_LIBRARY_CARD:"ALLOWED",OPEN_VIEWER:"ALLOWED",PAGE_1:"ALLOWED",LATER_PAGES:"ALLOWED",RIGHT_HAND_GUIDANCE:"ALLOWED",LEFT_HAND_GUIDANCE:"ALLOWED"},recommendedAction:"NONE",policy:null,authorityReasons:["ACTIVE_PATH_SUBSCRIPTION"]})};

describe("PSP-PIANO/F0-CORE canonical Practice runtime",()=>{
  it("publishes the 3-page fixture, preserves optional Worksheet, and keeps v1 immutable after v2",async()=>{
    const fixture=await makeFixture("always-with-me"),actor=await makeUser();
    const resource=await practice.createResource(context(),actor,{pathProgramId:fixture.path,pianoRepertoireItemId:fixture.item,family:"JOURNEY",title:"Always With Me"});
    const v1=await practice.replaceDraftPages(context(),actor,resource.draft!.id,{expectedRevision:1,pages:[{sheetMediaAssetId:fixture.sheet1,worksheetMediaAssetId:fixture.worksheet1},{sheetMediaAssetId:fixture.sheet2},{sheetMediaAssetId:fixture.sheet3,worksheetMediaAssetId:fixture.worksheet3}]});
    const published1=await practice.publish(context(),actor,v1.id,v1.revision);
    expect(published1.currentPublished?.pages.map(page=>Boolean(page.worksheetMediaAssetId))).toEqual([true,false,true]);
    await expect(db.prepare(`UPDATE practice_pages SET page_order=9 WHERE id=?`).bind(published1.currentPublished!.pages[0]!.id).run()).rejects.toThrow(/PRACTICE_PUBLISHED_IMMUTABLE/);
    const draft2=await practice.ensureDraft(context(),actor,resource.id),renamed=await practice.updateDraft(context(),actor,draft2.id,{title:"Always With Me — v2",expectedRevision:draft2.revision});
    const v2=await practice.replaceDraftPages(context(),actor,draft2.id,{expectedRevision:renamed.revision,pages:[{sheetMediaAssetId:fixture.sheet3,worksheetMediaAssetId:fixture.worksheet3},{sheetMediaAssetId:fixture.sheet2},{sheetMediaAssetId:fixture.sheet1,worksheetMediaAssetId:fixture.worksheet1}]});
    const published2=await practice.publish(context(),actor,v2.id,v2.revision),old=await practice.version(published1.currentPublished!.id);
    expect(published2).toMatchObject({title:"Always With Me — v2",currentPublished:{versionNumber:2,title:"Always With Me — v2"}});
    const memberAfterV2=new PianoPracticeMemberService(practice,allowedAccess);
    expect((await memberAfterV2.read(createCanonicalId<"student_profile">(),resource.id,at)).version).toMatchObject({number:2,title:"Always With Me — v2"});
    expect(old).toMatchObject({versionNumber:1,title:"Always With Me"});
    expect(old?.pages.map(page=>page.sheetMediaAssetId)).toEqual([fixture.sheet1,fixture.sheet2,fixture.sheet3]);
    expect(await count(`SELECT count(*) count FROM student_repertoire_progress WHERE piano_repertoire_item_id=?`,fixture.item)).toBe(0);
  });

  it("fails publish closed when Sheet media is no longer usable",async()=>{
    const fixture=await makeFixture("invalid-media"),actor=await makeUser(),resource=await practice.createResource(context(),actor,{pathProgramId:fixture.path,pianoRepertoireItemId:fixture.item,family:"JOURNEY",title:"Invalid Media"});
    await expect(practice.replaceDraftPages(context(),actor,resource.draft!.id,{expectedRevision:1,pages:[{sheetMediaAssetId:createCanonicalId<"media_asset">()}]})).rejects.toMatchObject({code:ErrorCode.PracticeMediaInvalid});
  });

  it("rejects media bound to a different Practice Path at service and SQL boundaries",async()=>{
    const source=await makeFixture("media-source-path"),target=await makeFixture("media-target-path"),actor=await makeUser();
    const resource=await practice.createResource(context(),actor,{pathProgramId:target.path,pianoRepertoireItemId:target.item,family:"JOURNEY",title:"Target Path"});
    await expect(practice.replaceDraftPages(context(),actor,resource.draft!.id,{expectedRevision:1,pages:[{sheetMediaAssetId:source.sheet1}]})).rejects.toMatchObject({code:ErrorCode.PracticeMediaInvalid});
    await expect(db.prepare(`INSERT INTO practice_pages(id,version_id,page_order,sheet_media_asset_id,worksheet_media_asset_id,revision,created_at,updated_at) VALUES(?,?,1,?,NULL,1,?,?)`).bind(createCanonicalId<"practice_page">(),resource.draft!.id,source.sheet1,at,at).run()).rejects.toThrow(/PRACTICE_MEDIA_INVALID/);
  });

  it("projects only current published pages and hides absent Worksheet without fabrication",async()=>{
    const fixture=await makeFixture("member-read"),actor=await makeUser(),resource=await practice.createResource(context(),actor,{pathProgramId:fixture.path,pianoRepertoireItemId:fixture.item,family:"JOURNEY",title:"Member Read"});
    const draft=await practice.replaceDraftPages(context(),actor,resource.draft!.id,{expectedRevision:1,pages:[{sheetMediaAssetId:fixture.sheet1,worksheetMediaAssetId:fixture.worksheet1},{sheetMediaAssetId:fixture.sheet2},{sheetMediaAssetId:fixture.sheet3,worksheetMediaAssetId:fixture.worksheet3}]});
    await practice.publish(context(),actor,draft.id,draft.revision);
    const member=new PianoPracticeMemberService(practice,allowedAccess),student=createCanonicalId<"student_profile">();
    const projection=await member.read(student,resource.id,at);
    expect(projection.pages.map(page=>Boolean(page.worksheetMediaPath))).toEqual([true,false,true]);
    expect(projection.pages.every(page=>page.sheetMediaPath.includes(resource.id))).toBe(true);
  });

  it("fails closed when server authority locks later Practice pages",async()=>{
    const fixture=await makeFixture("locked-later"),actor=await makeUser(),resource=await practice.createResource(context(),actor,{pathProgramId:fixture.path,pianoRepertoireItemId:fixture.item,family:"JOURNEY",title:"Locked Later"});
    const draft=await practice.replaceDraftPages(context(),actor,resource.draft!.id,{expectedRevision:1,pages:[{sheetMediaAssetId:fixture.sheet1},{sheetMediaAssetId:fixture.sheet2}]});await practice.publish(context(),actor,draft.id,draft.revision);
    const lockedAccess:Pick<PianoContentAccessService,"resolvePianoContentAccess">={resolvePianoContentAccess:input=>allowedAccess.resolvePianoContentAccess(input).then(decision=>({...decision,capabilities:{...decision.capabilities,LATER_PAGES:"LOCKED"}}))};
    const member=new PianoPracticeMemberService(practice,lockedAccess),student=createCanonicalId<"student_profile">();
    await expect(member.read(student,resource.id,at)).rejects.toMatchObject({code:ErrorCode.PracticeForbidden});
    const published=await practice.getPublished(resource.id);
    await expect(member.mediaAsset(student,resource.id,published.currentPublished!.pages[0]!.id,"SHEET",at)).rejects.toMatchObject({code:ErrorCode.PracticeForbidden});
  });

  it("keeps stale dependent writes fenced by the winning mutation token",async()=>{
    const fixture=await makeFixture("stale-token"),actor=await makeUser(),resource=await practice.createResource(context(),actor,{pathProgramId:fixture.path,pianoRepertoireItemId:fixture.item,family:"JOURNEY",title:"Stale Token"});
    const winner=await practice.replaceDraftPages(context(),actor,resource.draft!.id,{expectedRevision:1,pages:[{sheetMediaAssetId:fixture.sheet1},{sheetMediaAssetId:fixture.sheet2}]});
    const before=winner.pages.map(page=>page.id),loserToken=createCanonicalId<"practice_mutation">(),loserPage=createCanonicalId<"practice_page">();
    const results=await db.batch([
      db.prepare(`UPDATE practice_resource_versions SET revision=revision+1,last_mutation_token=?,updated_at=? WHERE id=? AND status='DRAFT' AND revision=1`).bind(loserToken,at,winner.id),
      db.prepare(`DELETE FROM practice_pages WHERE version_id=? AND EXISTS(SELECT 1 FROM practice_resource_versions WHERE id=? AND revision=2 AND last_mutation_token=?)`).bind(winner.id,winner.id,loserToken),
      db.prepare(`INSERT INTO practice_pages(id,version_id,page_order,sheet_media_asset_id,worksheet_media_asset_id,revision,created_at,updated_at) SELECT ?,?,1,?,NULL,1,?,? WHERE EXISTS(SELECT 1 FROM practice_resource_versions WHERE id=? AND revision=2 AND last_mutation_token=?)`).bind(loserPage,winner.id,fixture.sheet3,at,at,winner.id,loserToken),
    ]);
    expect(results.map(value=>Number(value.meta.changes??0))).toEqual([0,0,0]);
    expect((await practice.version(winner.id))!.pages.map(page=>page.id)).toEqual(before);
  });

  it("DB publish transition couples history, current pointer, audit, and page immutability",async()=>{
    const fixture=await makeFixture("sql-publish"),actor=await makeUser(),resource=await practice.createResource(context(),actor,{pathProgramId:fixture.path,pianoRepertoireItemId:fixture.item,family:"JOURNEY",title:"SQL Publish"});
    let draft=await practice.replaceDraftPages(context(),actor,resource.draft!.id,{expectedRevision:1,pages:[{sheetMediaAssetId:fixture.sheet1}]});
    const v1=await practice.publish(context(),actor,draft.id,draft.revision),v2=await practice.ensureDraft(context(),actor,resource.id);
    draft=await practice.replaceDraftPages(context(),actor,v2.id,{expectedRevision:v2.revision,pages:[{sheetMediaAssetId:fixture.sheet1},{sheetMediaAssetId:fixture.sheet2}]});
    await expect(db.prepare(`UPDATE practice_pages SET version_id=? WHERE id=?`).bind(v1.currentPublished!.id,draft.pages[1]!.id).run()).rejects.toThrow(/PRACTICE_PUBLISHED_IMMUTABLE/);
    const token=createCanonicalId<"practice_mutation">(),auditId=createCanonicalId<"audit_event">(),requestId=createCanonicalId<"request">();
    await expect(db.prepare(`UPDATE practice_resource_versions SET status='PUBLISHED',revision=revision+1,last_mutation_token=?,updated_at=?,published_at=?,published_by_user_id=?,publish_audit_event_id=?,publish_request_id=?,publish_environment='development' WHERE id=? AND revision=?`).bind(token,at,at,actor,auditId,requestId,draft.id,draft.revision).run()).rejects.toThrow(/PRACTICE_(PUBLISH_INVALID|PUBLISHED_IMMUTABLE)/);
    expect(await db.prepare(`SELECT current_published_version_id FROM practice_resources WHERE id=?`).bind(resource.id).first()).toMatchObject({current_published_version_id:v1.currentPublished!.id});
    expect(await db.prepare(`SELECT count(*) count FROM audit_events WHERE id=?`).bind(auditId).first<{count:number}>()).toMatchObject({count:0});
    const published2=await practice.publish(context(),actor,draft.id,draft.revision);
    expect(published2.currentPublishedVersionId).toBe(draft.id);
    await expect(db.prepare(`UPDATE practice_resources SET current_published_version_id=NULL,last_publish_token=NULL,revision=revision+1,updated_at=? WHERE id=?`).bind(at,resource.id).run()).rejects.toThrow(/PRACTICE_(PUBLISH_INVALID|PUBLISHED_IMMUTABLE)/);
    const injectedVersion=createCanonicalId<"practice_resource_version">(),injectedToken=createCanonicalId<"practice_mutation">(),injectedAudit=createCanonicalId<"audit_event">(),injectedRequest=createCanonicalId<"request">();
    await expect(db.prepare(`INSERT INTO practice_resource_versions(id,resource_id,version_number,title,format_definition,status,revision,last_mutation_token,created_by_user_id,created_at,updated_at,published_at,published_by_user_id,publish_audit_event_id,publish_request_id,publish_environment) VALUES(?,?,3,'Injected','PIANO_SHEET_176X250_8ROW_V1','PUBLISHED',2,?,?,?,?,?,?,?,?,'development')`).bind(injectedVersion,resource.id,injectedToken,actor,at,at,at,actor,injectedAudit,injectedRequest).run()).rejects.toThrow(/PRACTICE_(PUBLISH_INVALID|PUBLISHED_IMMUTABLE)/);
  });

  it("locks repertoire access context once a Practice Resource references it",async()=>{
    const pathA=(await paths.create(context(),{code:unique("context-a"),displayName:"Context A"})).id,pathB=(await paths.create(context(),{code:unique("context-b"),displayName:"Context B"})).id,profiles=await catalog.profiles(),journey=profiles.find(value=>value.code==="HANH_TRINH_V1")!,starter=profiles.find(value=>value.code==="KHOI_HANH_V1")!;
    const item=await catalog.createItem(context(),{pathProgramId:pathA,code:unique("context-item"),title:"Context Item",repertoireClass:"HANH_TRINH",progressionProfileId:journey.id,status:"DRAFT"}),actor=await makeUser();
    await practice.createResource(context(),actor,{pathProgramId:pathA,pianoRepertoireItemId:item.id,family:"JOURNEY",title:"Context Lock"});
    await expect(catalog.updateItem(context(),item.id,{pathProgramId:pathB,code:item.code,title:item.title,repertoireClass:"HANH_TRINH",progressionProfileId:journey.id,status:"DRAFT",expectedVersion:1})).rejects.toMatchObject({code:ErrorCode.Conflict});
    await expect(catalog.updateItem(context(),item.id,{pathProgramId:pathA,code:item.code,title:item.title,repertoireClass:"KHOI_HANH",progressionProfileId:starter.id,status:"DRAFT",expectedVersion:1})).rejects.toMatchObject({code:ErrorCode.Conflict});
    const family=await specialties.createFamily(context(),{pathProgramId:pathA,code:unique("context-family"),displayName:"Context Family"}),module=await specialties.createModule(context(),{familyId:family.id,code:unique("context-module"),displayName:"Context Module",level:1});
    await expect(catalog.updateItem(context(),item.id,{pathProgramId:pathA,code:item.code,title:item.title,repertoireClass:"HANH_TRINH",specialtyModuleId:module.id,progressionProfileId:journey.id,status:"DRAFT",expectedVersion:1})).rejects.toMatchObject({code:ErrorCode.Conflict});
    await expect(catalog.getItem(item.id)).resolves.toMatchObject({pathProgramId:pathA,repertoireClass:"HANH_TRINH",specialtyModuleId:null,progressionProfileId:journey.id,version:1});
  });

  it("does not derive PUBLISHED from forged D1 certificate state",async()=>{
    const fixture=await makeFixture("forged-certificate"),actor=await makeUser(),resource=await practice.createResource(context(),actor,{pathProgramId:fixture.path,pianoRepertoireItemId:fixture.item,family:"JOURNEY",title:"Forged Certificate"});
    const draft=await practice.replaceDraftPages(context(),actor,resource.draft!.id,{expectedRevision:1,pages:[{sheetMediaAssetId:fixture.sheet1}]});
    const source=await db.prepare(`SELECT last_mutation_token FROM practice_resource_versions WHERE id=?`).bind(draft.id).first<{last_mutation_token:string}>(),auditId=createCanonicalId<"audit_event">(),requestId=createCanonicalId<"request">();
    await expect(db.prepare(`UPDATE practice_resource_versions SET status='PUBLISHED' WHERE id=?`).bind(draft.id).run()).rejects.toThrow();
    await db.prepare(`INSERT INTO practice_publication_certificates(version_id,resource_id,source_revision,source_mutation_token,manifest_json,manifest_sha256,key_id,signature_hex,published_at,published_by_user_id,request_id,audit_event_id,environment) VALUES(?,?,?,?,?,'${"0".repeat(64)}','v1','${"0".repeat(64)}',?,?,?,?,'development')`).bind(draft.id,resource.id,draft.revision,source!.last_mutation_token,'{}',at,actor,requestId,auditId).run();
    await db.prepare(`UPDATE practice_resource_versions SET status='FROZEN',revision=revision+1,last_mutation_token=?,updated_at=?,published_at=?,published_by_user_id=?,publish_audit_event_id=?,publish_request_id=?,publish_environment='development' WHERE id=? AND revision=?`).bind(createCanonicalId<"practice_mutation">(),at,at,actor,auditId,requestId,draft.id,draft.revision).run();
    expect(await db.prepare(`SELECT current_published_version_id FROM practice_resources WHERE id=?`).bind(resource.id).first()).toMatchObject({current_published_version_id:draft.id});
    await expect(practice.getPublished(resource.id)).rejects.toMatchObject({code:ErrorCode.NotFound});
    await expect(practice.version(draft.id)).resolves.toBeNull();
    await expect(practice.getResource(resource.id)).resolves.toMatchObject({currentPublishedVersionId:null,currentPublished:null});
  });

  it("fails BO permission closed before querying Practice data",async()=>{
    const path=createCanonicalId<"path_program">(),access={authorizeSurface:vi.fn(),authorize:vi.fn(()=>Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"denied",category:"forbidden",httpStatus:403})))};
    await expect(dispatchPianoPracticeTransport(env,context(),access as never,{userId:createCanonicalId<"access_user">()} as never,{method:"GET",path:`practice/resources?pathProgramId=${path}`})).rejects.toMatchObject({code:ErrorCode.PracticeForbidden});
  });

  it("rejects a cross-Student member read before Practice projection",async()=>{
    const student=createCanonicalId<"student_profile">(),resource=createCanonicalId<"practice_resource">(),read=vi.fn();
    const denied=new DomainError({code:ErrorCode.ParentStudentAccessDenied,message:"denied",category:"forbidden",httpStatus:403});
    const dependencies={resolver:{resolve:vi.fn(()=>Promise.resolve({principal:{parentUserId:createCanonicalId<"parent_user">()} as never,context:context()})),requireStudent:vi.fn(()=>Promise.reject(denied))},practice:{read,mediaAsset:vi.fn()},protectedMedia:{requireUsable:vi.fn()},clock:()=>new Date(at)};
    const request=new Request(`https://core.invalid/v1/member/students/${student}/piano/practice-resources/${resource}`,{headers:{authorization:"Bearer "+"a".repeat(43)}});
    await expect(memberPianoPractice(request,env,context(),dependencies as never)).rejects.toMatchObject({code:ErrorCode.ParentStudentAccessDenied});
    expect(read).not.toHaveBeenCalled();
  });

  it("rejects wrong-bucket and missing-object media before publish",async()=>{
    const actor=await makeUser(),fixture=await makeFixture("publish-media");
    const wrongBucket=await makeMedia("wrong-bucket",fixture.path,{bucket:"other-private-bucket"});
    const resource=await practice.createResource(context(),actor,{pathProgramId:fixture.path,pianoRepertoireItemId:fixture.item,family:"JOURNEY",title:"Publish Media"});
    let draft=await practice.replaceDraftPages(context(),actor,resource.draft!.id,{expectedRevision:1,pages:[{sheetMediaAssetId:wrongBucket}]});
    await expect(practice.publish(context(),actor,draft.id,draft.revision)).rejects.toMatchObject({code:ErrorCode.PracticeMediaInvalid});
    const missing=await makeMedia("missing-object",fixture.path,{objectExists:false});
    draft=await practice.replaceDraftPages(context(),actor,draft.id,{expectedRevision:draft.revision,pages:[{sheetMediaAssetId:missing}]});
    await expect(practice.publish(context(),actor,draft.id,draft.revision)).rejects.toMatchObject({code:ErrorCode.PracticeMediaInvalid});
    const noMime=await makeMedia("missing-object-mime",fixture.path,{objectMime:null});
    draft=await practice.replaceDraftPages(context(),actor,draft.id,{expectedRevision:draft.revision,pages:[{sheetMediaAssetId:noMime}]});
    await expect(practice.publish(context(),actor,draft.id,draft.revision)).rejects.toMatchObject({code:ErrorCode.PracticeMediaInvalid});
  });

  it("rejects protected objects whose exact MIME or byte size cannot be proven",async()=>{
    const actor=await makeUser(),fixture=await makeFixture("publish-integrity");
    const media=[await makeMedia("missing-object-mime",fixture.path,{objectMime:null}),await makeMedia("missing-asset-size",fixture.path,{assetByteSize:null,objectByteSize:4}),await makeMedia("missing-object-size",fixture.path,{assetByteSize:4,objectByteSize:null}),await makeMedia("mismatched-object-size",fixture.path,{assetByteSize:4,objectByteSize:5})];
    const resource=await practice.createResource(context(),actor,{pathProgramId:fixture.path,pianoRepertoireItemId:fixture.item,family:"JOURNEY",title:"Publish Integrity"});
    let draft=resource.draft!;
    for(const sheetMediaAssetId of media){draft=await practice.replaceDraftPages(context(),actor,draft.id,{expectedRevision:draft.revision,pages:[{sheetMediaAssetId}]});await expect(practice.publish(context(),actor,draft.id,draft.revision)).rejects.toMatchObject({code:ErrorCode.PracticeMediaInvalid});}
  });

  it("maps protected-media metadata outages to retryable dependency failures",async()=>{
    const metadataFailure=new Error("media metadata unavailable");
    const unavailableMedia=new ProtectedMemberMediaUsabilityService({get:()=>Promise.reject(metadataFailure)},{get:vi.fn()},"pino-member-media-test");
    await expect(unavailableMedia.requireUsable(createCanonicalId<"media_asset">())).rejects.toMatchObject({code:ErrorCode.MemberContentMediaStorageUnavailable,httpStatus:503,retryable:true});
    const fixture=await makeFixture("metadata-outage"),actor=await makeUser();
    const unavailablePractice=new PianoPracticeService(db,()=>new Date(at),mediaAssets,unavailableMedia,publication);
    const resource=await unavailablePractice.createResource(context(),actor,{pathProgramId:fixture.path,pianoRepertoireItemId:fixture.item,family:"JOURNEY",title:"Metadata Outage"});
    const draft=await unavailablePractice.replaceDraftPages(context(),actor,resource.draft!.id,{expectedRevision:1,pages:[{sheetMediaAssetId:fixture.sheet1}]});
    await expect(unavailablePractice.publish(context(),actor,draft.id,draft.revision)).rejects.toMatchObject({code:ErrorCode.PracticeDependencyUnavailable,httpStatus:503,retryable:true});
  });

  it("maps unavailable Practice dependencies to a stable retryable failure",async()=>{
    const unavailablePractice={getPublished:()=>Promise.reject(new Error("dependency down")),publishedMediaSeal:()=>Promise.reject(new Error("dependency down"))};
    await expect(new PianoPracticeMemberService(unavailablePractice,allowedAccess).read(createCanonicalId<"student_profile">(),createCanonicalId<"practice_resource">(),at)).rejects.toMatchObject({code:ErrorCode.PracticeDependencyUnavailable,httpStatus:503,retryable:true});
  });
});

async function makeFixture(prefix:string){
  const path=(await paths.create(context(),{code:unique(prefix),displayName:prefix})).id,profile=(await catalog.profiles()).find(value=>value.code==="HANH_TRINH_V1")!;
  const item=(await catalog.createItem(context(),{pathProgramId:path,code:unique(`${prefix}-item`),title:prefix,repertoireClass:"HANH_TRINH",progressionProfileId:profile.id,status:"PUBLISHED"})).id;
  const sheet1=await makeMedia(`${prefix}-s1`,path),sheet2=await makeMedia(`${prefix}-s2`,path),sheet3=await makeMedia(`${prefix}-s3`,path),worksheet1=await makeMedia(`${prefix}-w1`,path),worksheet3=await makeMedia(`${prefix}-w3`,path);
  return{path,item,sheet1,sheet2,sheet3,worksheet1,worksheet3};
}
async function makeUser(){const id=createCanonicalId<"access_user">();await db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(id,at,at).run();return id;}
async function makeMedia(prefix:string,pathProgramId:CanonicalId<"path_program">,options:{mimeType?:string;bucket?:string;objectExists?:boolean;objectMime?:string|null;assetByteSize?:number|null;objectByteSize?:number|null}={}){const id=createCanonicalId<"media_asset">(),mimeType=options.mimeType??"image/webp",bucket=options.bucket??"pino-member-media-test",objectKey=`${prefix}/${id}.webp`,assetByteSize=options.assetByteSize===undefined?4:options.assetByteSize,bindingUser=await makeUser();await db.batch([db.prepare(`INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,byte_size,status,delivery_class,created_at,updated_at) VALUES(?,'r2',?,?,?,?,'ready','PROTECTED_MEMBER',?,?)`).bind(id,bucket,objectKey,mimeType,assetByteSize,at,at),db.prepare(`INSERT INTO practice_media_bindings(media_asset_id,path_program_id,created_by_user_id,created_at) VALUES(?,?,?,?)`).bind(id,pathProgramId,bindingUser,at)]);if(options.objectExists!==false)objects.set(objectKey,{mimeType:options.objectMime===undefined?mimeType:options.objectMime,byteSize:options.objectByteSize===undefined?assetByteSize:options.objectByteSize,etag:`etag-${id}`,version:`version-${id}`});return id;}
async function count(sql:string,...values:unknown[]){return Number((await db.prepare(sql).bind(...values).first<{count:number}>())?.count??0);}
function unique(prefix:string){return`${prefix}-${createCanonicalId().slice(-8)}`.toLowerCase();}
