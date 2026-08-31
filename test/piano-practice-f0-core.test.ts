import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { PathProgramService } from "../src/modules/catalog/application/path-program-service";
import { PianoCatalogService } from "../src/modules/catalog/application/piano-catalog-service";
import type { PianoContentAccessService } from "../src/modules/member-content/application/piano-content-access-service";
import { PianoPracticeMemberService } from "../src/modules/piano-practice/application/piano-practice-member-service";
import { PianoPracticeService } from "../src/modules/piano-practice/application/piano-practice-service";
import { DomainError } from "../src/platform/errors/domain-error";
import { ErrorCode } from "../src/platform/errors/error-codes";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { dispatchPianoPracticeTransport } from "../src/transport/bo/piano-practice-transport";
import { memberPianoPractice } from "../src/transport/http/routes/member-piano-practice";

const db=env.DB,at="2026-08-31T13:40:00.000Z",context=()=>createRequestContext("development"),paths=new PathProgramService(db),catalog=new PianoCatalogService(db),practice=new PianoPracticeService(db,()=>new Date(at));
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
    await expect(new PianoPracticeMemberService(practice,lockedAccess).read(createCanonicalId<"student_profile">(),resource.id,at)).rejects.toMatchObject({code:ErrorCode.PracticeForbidden});
  });

  it("fails BO permission closed before querying Practice data",async()=>{
    const path=createCanonicalId<"path_program">(),access={authorizeSurface:vi.fn(),authorize:vi.fn(()=>Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"denied",category:"forbidden",httpStatus:403})))};
    await expect(dispatchPianoPracticeTransport(env,context(),access as never,{userId:createCanonicalId<"access_user">()} as never,{method:"GET",path:`practice/resources?pathProgramId=${path}`})).rejects.toMatchObject({code:ErrorCode.PracticeForbidden});
  });

  it("rejects a cross-Student member read before Practice projection",async()=>{
    const student=createCanonicalId<"student_profile">(),resource=createCanonicalId<"practice_resource">(),read=vi.fn();
    const denied=new DomainError({code:ErrorCode.ParentStudentAccessDenied,message:"denied",category:"forbidden",httpStatus:403});
    const dependencies={resolver:{resolve:vi.fn(()=>Promise.resolve({principal:{parentUserId:createCanonicalId<"parent_user">()} as never,context:context()})),requireStudent:vi.fn(()=>Promise.reject(denied))},practice:{read,mediaAsset:vi.fn()},mediaAssets:{get:vi.fn()},storage:{get:vi.fn()},bucketIdentity:"pino-member-media-test",clock:()=>new Date(at)};
    const request=new Request(`https://core.invalid/v1/member/students/${student}/piano/practice-resources/${resource}`,{headers:{authorization:"Bearer "+"a".repeat(43)}});
    await expect(memberPianoPractice(request,env,context(),dependencies as never)).rejects.toMatchObject({code:ErrorCode.ParentStudentAccessDenied});
    expect(read).not.toHaveBeenCalled();
  });

  it("rejects unsupported protected media MIME before storage read",async()=>{
    const student=createCanonicalId<"student_profile">(),resource=createCanonicalId<"practice_resource">(),page=createCanonicalId<"practice_page">(),assetId=createCanonicalId<"media_asset">(),storageGet=vi.fn();
    const dependencies={resolver:{resolve:vi.fn(()=>Promise.resolve({principal:{parentUserId:createCanonicalId<"parent_user">()} as never,context:context()})),requireStudent:vi.fn(()=>Promise.resolve({id:student,displayName:"Learner"}))},practice:{read:vi.fn(),mediaAsset:vi.fn(()=>Promise.resolve(assetId))},mediaAssets:{get:vi.fn(()=>Promise.resolve({id:assetId,status:"ready",deliveryClass:"PROTECTED_MEMBER",mimeType:"text/html",bucket:"pino-member-media-test",objectKey:"bad.html"}))},storage:{get:storageGet},bucketIdentity:"pino-member-media-test",clock:()=>new Date(at)};
    const request=new Request(`https://core.invalid/v1/member/students/${student}/piano/practice-resources/${resource}/pages/${page}/media/SHEET`,{headers:{authorization:"Bearer "+"a".repeat(43)}});
    await expect(memberPianoPractice(request,env,context(),dependencies as never)).rejects.toMatchObject({code:ErrorCode.MemberContentMediaUnavailable});
    expect(storageGet).not.toHaveBeenCalled();
  });

  it("maps unavailable Practice dependencies to a stable retryable failure",async()=>{
    const unavailablePractice={getPublished:()=>Promise.reject(new Error("dependency down"))};
    await expect(new PianoPracticeMemberService(unavailablePractice,allowedAccess).read(createCanonicalId<"student_profile">(),createCanonicalId<"practice_resource">(),at)).rejects.toMatchObject({code:ErrorCode.PracticeDependencyUnavailable,httpStatus:503,retryable:true});
  });
});

async function makeFixture(prefix:string){
  const path=(await paths.create(context(),{code:unique(prefix),displayName:prefix})).id,profile=(await catalog.profiles()).find(value=>value.code==="HANH_TRINH_V1")!;
  const item=(await catalog.createItem(context(),{pathProgramId:path,code:unique(`${prefix}-item`),title:prefix,repertoireClass:"HANH_TRINH",progressionProfileId:profile.id,status:"PUBLISHED"})).id;
  const sheet1=await makeMedia(`${prefix}-s1`),sheet2=await makeMedia(`${prefix}-s2`),sheet3=await makeMedia(`${prefix}-s3`),worksheet1=await makeMedia(`${prefix}-w1`),worksheet3=await makeMedia(`${prefix}-w3`);
  return{path,item,sheet1,sheet2,sheet3,worksheet1,worksheet3};
}
async function makeUser(){const id=createCanonicalId<"access_user">();await db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(id,at,at).run();return id;}
async function makeMedia(prefix:string){const id=createCanonicalId<"media_asset">();await db.prepare(`INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,status,delivery_class,created_at,updated_at) VALUES(?,'r2','pino-member-media-test',?,'image/webp','ready','PROTECTED_MEMBER',?,?)`).bind(id,`${prefix}/${id}.webp`,at,at).run();return id;}
async function count(sql:string,...values:unknown[]){return Number((await db.prepare(sql).bind(...values).first<{count:number}>())?.count??0);}
function unique(prefix:string){return`${prefix}-${createCanonicalId().slice(-8)}`.toLowerCase();}
