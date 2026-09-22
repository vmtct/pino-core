import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { WebCmsService } from "../src/modules/web-cms/application/web-cms-service";
import { manifestEntries } from "../src/modules/web-cms/domain/editorial-content";
import { createCanonicalId, type CanonicalId } from "../src/platform/ids/canonical-id";
import { dispatchWebCmsTransport } from "../src/transport/bo/web-cms-transport";
import { publicWebCms } from "../src/transport/http/routes/public-web-cms";
import { executeFounderRequest } from "../src/transport/founder/founder-transport";

const db=env.DB;const service=new WebCmsService(db);const access=new AccessService(db);let actor:CanonicalId<"access_user">;let seq=1;
const ctx=()=>createRequestContext("development");
const replay=()=>{const n=seq++;return{idempotencyKeyHash:n.toString(16).padStart(64,"0"),requestFingerprint:(n+10000).toString(16).padStart(64,"0")};};
const text=(vi:string,en:string)=>({type:"TEXT" as const,values:{vi,en}});
const image=(mediaAssetId:CanonicalId<"media_asset">,vi="Ảnh",en="Image")=>({type:"IMAGE" as const,mediaAssetId,alt:{vi,en}});

beforeAll(async()=>{await ensurePermissionRegistry(db,ctx());actor=createCanonicalId<"access_user">();const at=new Date().toISOString();await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(actor,at,at).run();});

async function manifestRevision(site:"PINOHOUSE"|"TOPPI"|"AFTERWORK"){const row=await db.prepare(`SELECT revision FROM web_cms_manifests WHERE site=?`).bind(site).first<{revision:number}>();return row!.revision;}
async function syncText(site:"PINOHOUSE"|"TOPPI"|"AFTERWORK",page:string,key:string,fallback=text("Mặc định","Fallback")){return service.syncManifest(ctx(),actor,{...replay(),site,expectedRevision:await manifestRevision(site),slots:manifestEntries([{page,key,kind:"BODY",fallback}])});}
async function slot(site:"PINOHOUSE"|"TOPPI"|"AFTERWORK",page:string){return (await service.registry({site,page}))[0]!;}
async function media(deliveryClass:"PUBLIC"|"PROTECTED_MEMBER",key:string){const id=createCanonicalId<"media_asset">(),at=new Date().toISOString();await db.prepare(`INSERT INTO media_assets(id,provider,bucket,object_key,mime_type,status,delivery_class,created_at,updated_at) VALUES(?,'r2','test',?,'image/webp','ready',?,?,?)`).bind(id,key,deliveryClass,at,at).run();return id;}
function bundleSlot(bundle:Awaited<ReturnType<WebCmsService["publicBundle"]>>,page:string,key:string){return bundle.pages.find(item=>item.page===page)!.slots.find(item=>item.key===key)!;}
describe("PLT-WEB-CMS F0 core",()=>{
  it("keeps source fallback public until an explicit publish and rejects stale/idempotency drift",async()=>{
    const page=`home-${seq}`;await syncText("PINOHOUSE",page,"hero-copy");const registered=await slot("PINOHOUSE",page);
    expect(bundleSlot(await service.publicBundle("PINOHOUSE","vi"),page,"hero-copy")).toMatchObject({source:"FALLBACK",value:"Mặc định"});
    const evidence=replay(),draft=await service.saveDraft(ctx(),actor,registered.id,{...evidence,expectedRevision:registered.currentRevision,value:text("Bản nháp","Draft")});
    expect(await service.saveDraft(ctx(),actor,registered.id,{...evidence,expectedRevision:registered.currentRevision,value:text("Bản nháp","Draft")})).toEqual(draft);
    await expect(service.saveDraft(ctx(),actor,registered.id,{...evidence,requestFingerprint:"f".repeat(64),expectedRevision:registered.currentRevision,value:text("Khác","Other")})).rejects.toMatchObject({code:"WEB_CMS_IDEMPOTENCY_CONFLICT"});
    expect(bundleSlot(await service.publicBundle("PINOHOUSE","vi"),page,"hero-copy")).toMatchObject({source:"FALLBACK",value:"Mặc định"});
    await expect(service.saveDraft(ctx(),actor,registered.id,{...replay(),expectedRevision:registered.currentRevision,value:text("Stale","Stale")})).rejects.toMatchObject({code:"WEB_CMS_STALE_REVISION"});
    const published=await service.publishSlot(ctx(),actor,registered.id,{...replay(),expectedRevision:draft.revision});expect(published.state).toBe("PUBLISHED");
    expect(bundleSlot(await service.publicBundle("PINOHOUSE","en"),page,"hero-copy")).toMatchObject({source:"PUBLISHED",value:"Draft"});
  });

  it("creates a later immutable rollback publication without rewriting history",async()=>{
    const page=`about-${seq}`;await syncText("TOPPI",page,"intro");const registered=await slot("TOPPI",page);
    const firstDraft=await service.saveDraft(ctx(),actor,registered.id,{...replay(),expectedRevision:registered.currentRevision,value:text("Một","One")});
    const first=await service.publishSlot(ctx(),actor,registered.id,{...replay(),expectedRevision:firstDraft.revision});
    const secondDraft=await service.saveDraft(ctx(),actor,registered.id,{...replay(),expectedRevision:first.revision,value:text("Hai","Two")});
    const second=await service.publishSlot(ctx(),actor,registered.id,{...replay(),expectedRevision:secondDraft.revision});
    const rollback=await service.rollbackSlot(ctx(),actor,registered.id,{...replay(),expectedRevision:second.revision,targetRevisionId:first.id});
    expect(rollback).toMatchObject({state:"PUBLISHED",rollbackSourceRevisionId:first.id});expect(rollback.revision).toBeGreaterThan(second.revision);
    expect(bundleSlot(await service.publicBundle("TOPPI","en"),page,"intro")).toMatchObject({source:"PUBLISHED",value:"One"});
    await expect(db.prepare(`UPDATE web_cms_revisions SET text_en='mutated' WHERE id=?`).bind(first.id).run()).rejects.toThrow(/immutable/);
  });
  it("allows only ready PUBLIC image assets and keeps locale alt text in the public bundle",async()=>{
    const fallbackMedia=await media("PUBLIC",`site/cms/fallback-${seq}.webp`),nextMedia=await media("PUBLIC",`site/cms/next-${seq}.webp`),protectedMedia=await media("PROTECTED_MEMBER",`private/cms-${seq}.webp`),page=`gallery-${seq}`;
    const slots=manifestEntries([{page,key:"hero-image",kind:"IMAGE",fallback:image(fallbackMedia,"Ảnh mặc định","Fallback image")}]);
    await service.syncManifest(ctx(),actor,{...replay(),site:"AFTERWORK",expectedRevision:await manifestRevision("AFTERWORK"),slots});const registered=await slot("AFTERWORK",page);
    expect(bundleSlot(await service.publicBundle("AFTERWORK","en"),page,"hero-image")).toMatchObject({source:"FALLBACK",value:{mediaAssetId:fallbackMedia,alt:"Fallback image"}});
    await expect(service.saveDraft(ctx(),actor,registered.id,{...replay(),expectedRevision:registered.currentRevision,value:image(protectedMedia)})).rejects.toMatchObject({code:"WEB_CMS_MEDIA_INVALID"});
    const draft=await service.saveDraft(ctx(),actor,registered.id,{...replay(),expectedRevision:registered.currentRevision,value:image(nextMedia,"Ảnh mới","New image")});
    const published=await service.publishSlot(ctx(),actor,registered.id,{...replay(),expectedRevision:draft.revision});expect(published.value).toMatchObject({type:"IMAGE",mediaAssetId:nextMedia});
    const publicValue=bundleSlot(await service.publicBundle("AFTERWORK","vi"),page,"hero-image");expect(publicValue).toMatchObject({source:"PUBLISHED",value:{mediaAssetId:nextMedia,alt:"Ảnh mới"}});expect(String((publicValue.value as {url:string}).url)).toContain("assets.pinohouse.art/");
    await expect(db.prepare(`UPDATE media_assets SET status='archived' WHERE id=?`).bind(nextMedia).run()).rejects.toThrow(/WEB_CMS_MEDIA_INVALID/);
    await expect(db.prepare(`UPDATE media_assets SET object_key=? WHERE id=?`).bind(`site/cms/replaced-${seq}.webp`,nextMedia).run()).rejects.toThrow(/WEB_CMS_MEDIA_INVALID/);
  });

  it("rejects duplicate or business-authority manifest identities",()=>{
    expect(()=>manifestEntries([{page:"home",key:"pricing.hero",kind:"BODY",fallback:text("x","x")}])).toThrow();
    expect(()=>manifestEntries([{page:"home",key:"hero",kind:"BODY",fallback:text("x","x")},{page:"home",key:"hero",kind:"BODY",fallback:text("y","y")}])).toThrow();
  });

  it("fails closed when a slot pointer is redirected to another slot revision",async()=>{
    const pageA=`pointer-a-${seq}`,pageB=`pointer-b-${seq}`;await syncText("PINOHOUSE",pageA,"copy-a");const a=await slot("PINOHOUSE",pageA);const aDraft=await service.saveDraft(ctx(),actor,a.id,{...replay(),expectedRevision:a.currentRevision,value:text("A","A")});
    await syncText("PINOHOUSE",pageB,"copy-b");const b=await slot("PINOHOUSE",pageB);
    await expect(db.prepare(`UPDATE web_cms_slots SET current_draft_revision_id=? WHERE id=?`).bind(aDraft.id,b.id).run()).rejects.toThrow(/WEB_CMS_INVALID_VALUE/);
  });
  it("separates BO view, edit, publish, and media permissions",async()=>{
    const page=`bo-${seq}`,edit=await principalWith(["content.web.edit"]),view=await principalWith(["content.web.view"]),publish=await principalWith(["content.web.publish"]);
    await service.syncManifest(ctx(),actor,{...replay(),site:"TOPPI",expectedRevision:await manifestRevision("TOPPI"),slots:manifestEntries([{page,key:"headline",kind:"HEADING",fallback:text("Xin chào","Hello")}])});
    expect(await dispatchWebCmsTransport(env,ctx(),access,edit,{method:"POST",path:"web-cms/manifests/sync",idempotencyKey:`cms-sync-${seq++}`,body:{site:"TOPPI",expectedRevision:await manifestRevision("TOPPI"),slots:[]}})).toBeNull();
    const registered=await slot("TOPPI",page);expect((await dispatchWebCmsTransport(env,ctx(),access,view,{method:"GET",path:`web-cms/slots/${registered.id}`}))?.status).toBe(200);
    const saved=await dispatchWebCmsTransport(env,ctx(),access,edit,{method:"POST",path:`web-cms/slots/${registered.id}/draft`,idempotencyKey:`cms-draft-${seq++}`,body:{expectedRevision:registered.currentRevision,value:text("Duyệt","Review")}});expect(saved?.status).toBe(200);
    await expect(dispatchWebCmsTransport(env,ctx(),access,edit,{method:"POST",path:`web-cms/slots/${registered.id}/publish`,idempotencyKey:`cms-publish-denied-${seq++}`,body:{expectedRevision:(saved!.body.data as {revision:number}).revision}})).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});
    expect((await dispatchWebCmsTransport(env,ctx(),access,publish,{method:"POST",path:`web-cms/slots/${registered.id}/publish`,idempotencyKey:`cms-publish-${seq++}`,body:{expectedRevision:(saved!.body.data as {revision:number}).revision}}))?.status).toBe(200);
  });

  it("requires media.manage again when an IMAGE draft is published",async()=>{
    const page=`bo-image-${seq}`,asset=await media("PUBLIC",`site/cms/bo-${seq}.webp`),editor=await principalWith(["content.web.edit","content.web.media.manage"]),publisher=await principalWith(["content.web.publish"]),mediaPublisher=await principalWith(["content.web.publish","content.web.media.manage"]);
    await service.syncManifest(ctx(),actor,{...replay(),site:"AFTERWORK",expectedRevision:await manifestRevision("AFTERWORK"),slots:manifestEntries([{page,key:"cover-image",kind:"IMAGE",fallback:image(asset)}])});const registered=await slot("AFTERWORK",page);
    const saved=await dispatchWebCmsTransport(env,ctx(),access,editor,{method:"POST",path:`web-cms/slots/${registered.id}/draft`,idempotencyKey:`image-draft-${seq++}`,body:{expectedRevision:registered.currentRevision,value:image(asset,"Ảnh BO","BO image")}});const revision=(saved!.body.data as {revision:number}).revision;
    await expect(dispatchWebCmsTransport(env,ctx(),access,publisher,{method:"POST",path:`web-cms/slots/${registered.id}/publish`,idempotencyKey:`image-no-media-${seq++}`,body:{expectedRevision:revision}})).rejects.toMatchObject({code:"ACCESS_PERMISSION_DENIED"});
    expect((await dispatchWebCmsTransport(env,ctx(),access,mediaPublisher,{method:"POST",path:`web-cms/slots/${registered.id}/publish`,idempotencyKey:`image-with-media-${seq++}`,body:{expectedRevision:revision}}))?.status).toBe(200);
  });
  it("replays concurrent identical retries for manifest, draft, publish, and rollback",async()=>{
    const page=`race-${seq}`,slots=manifestEntries([{page,key:"copy",kind:"BODY",fallback:text("Mặc định","Fallback")}]),syncEvidence=replay(),syncInput={...syncEvidence,site:"PINOHOUSE" as const,expectedRevision:await manifestRevision("PINOHOUSE"),slots};
    const [syncA,syncB]=await Promise.all([service.syncManifest(ctx(),actor,syncInput),service.syncManifest(ctx(),actor,syncInput)]);expect(syncB).toEqual(syncA);
    const registered=await slot("PINOHOUSE",page),draftEvidence=replay(),draftInput={...draftEvidence,expectedRevision:registered.currentRevision,value:text("Một","One")};
    const [draftA,draftB]=await Promise.all([service.saveDraft(ctx(),actor,registered.id,draftInput),service.saveDraft(ctx(),actor,registered.id,draftInput)]);expect(draftB).toEqual(draftA);
    const publishEvidence=replay(),publishInput={...publishEvidence,expectedRevision:draftA.revision};
    const [publishedA,publishedB]=await Promise.all([service.publishSlot(ctx(),actor,registered.id,publishInput),service.publishSlot(ctx(),actor,registered.id,publishInput)]);expect(publishedB).toEqual(publishedA);
    const secondDraft=await service.saveDraft(ctx(),actor,registered.id,{...replay(),expectedRevision:publishedA.revision,value:text("Hai","Two")});
    const second=await service.publishSlot(ctx(),actor,registered.id,{...replay(),expectedRevision:secondDraft.revision});
    const rollbackEvidence=replay(),rollbackInput={...rollbackEvidence,expectedRevision:second.revision,targetRevisionId:publishedA.id};
    const [rollbackA,rollbackB]=await Promise.all([service.rollbackSlot(ctx(),actor,registered.id,rollbackInput),service.rollbackSlot(ctx(),actor,registered.id,rollbackInput)]);expect(rollbackB).toEqual(rollbackA);
  });
  it("syncs only the source-controlled manifest through private Founder transport and no-ops when unchanged",async()=>{
    const site="PINOHOUSE" as const,page=`founder-manifest-${seq}`,key="hero-copy",before=await manifestRevision(site);
    const manifest={schemaVersion:1,site,slots:[{page,key,kind:"BODY",fallback:text("Nguồn","Source")}]} as const;
    const fetchSpy=vi.spyOn(globalThis,"fetch").mockImplementation(()=>Promise.resolve(new Response(JSON.stringify(manifest),{status:200,headers:{"content-type":"application/json"}})));
    const founder={actorType:"founder" as const,subject:actor};
    try{
      const first=await executeFounderRequest(env,{method:"POST",path:"web-cms/manifests/sync",body:{site}},founder);
      expect(first.status).toBe(200);expect(first.body).toMatchObject({data:{site,revision:before+1,registeredCount:1,changed:true}});
      expect((await slot(site,page)).sourceFallback).toEqual(text("Nguồn","Source"));
      const second=await executeFounderRequest(env,{method:"POST",path:"web-cms/manifests/sync",body:{site}},founder);
      expect(second.status).toBe(200);expect(second.body).toMatchObject({data:{site,revision:before+1,registeredCount:1,changed:false}});
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    }finally{fetchSpy.mockRestore();}
  });
  it("rejects caller-supplied manifest locations and unsupported source sites",async()=>{
    const founder={actorType:"founder" as const,subject:actor};
    const injected=await executeFounderRequest(env,{method:"POST",path:"web-cms/manifests/sync",body:{site:"PINOHOUSE",sourceUrl:"https://example.invalid/manifest.json"}},founder);
    expect(injected).toMatchObject({status:400,body:{error:{code:"PLATFORM_INVALID_INPUT"}}});
    const unsupported=await executeFounderRequest(env,{method:"POST",path:"web-cms/manifests/sync",body:{site:"TOPPI"}},founder);
    expect(unsupported).toMatchObject({status:400,body:{error:{code:"WEB_CMS_INVALID_VALUE"}}});
  });

  it("keeps the unauthenticated public route bounded to published/fallback presentation data",async()=>{
    const page=`public-${seq}`;await syncText("PINOHOUSE",page,"public-copy",text("An toàn","Safe"));const registered=await slot("PINOHOUSE",page);await service.saveDraft(ctx(),actor,registered.id,{...replay(),expectedRevision:registered.currentRevision,value:text("Riêng tư","Private draft")});
    const response=await publicWebCms(new Request("https://core.example/v1/web-cms/bundles/PINOHOUSE?locale=en"),env,ctx());expect(response?.status).toBe(200);if(!response)throw new Error("Public Web CMS route was not handled");const payload=await response.json();const serialized=JSON.stringify(payload);
    expect(serialized).toContain("Safe");expect(serialized).not.toContain("Private draft");for(const forbidden of ["draftRevisionId","publishedRevisionId","createdByUserId","currentRevision","audit"])expect(serialized).not.toContain(forbidden);
  });
});

async function principalWith(keys:string[]):Promise<AccessPrincipal>{const userId=createCanonicalId<"access_user">(),roleId=createCanonicalId<"access_role">(),at=new Date(Date.now()-1000).toISOString();await db.batch([
  db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(userId,at,at),
  db.prepare(`INSERT INTO access_roles(id,role_key,display_name,role_type,status,created_at,updated_at) VALUES(?,?,?,'custom','active',?,?)`).bind(roleId,`web-cms-${userId.slice(-8)}`,"Web CMS test",at,at),
  db.prepare(`INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key='team.bo.access'`).bind(roleId,at),
  ...keys.map(key=>db.prepare(`INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key=?`).bind(roleId,at,key)),
  db.prepare(`INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,status,created_at) VALUES(?,?,?,'GLOBAL',NULL,?,'active',?)`).bind(createCanonicalId<"access_role_assignment">(),userId,roleId,at,at),
]);return{userId,staffMemberId:null,externalProvider:"local_password",externalSubject:`web-cms-${userId}`,email:`web-cms-${userId.slice(-8)}@pino.invalid`};}
