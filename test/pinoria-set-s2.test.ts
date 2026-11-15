import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {DomainError} from "../src/platform/errors/domain-error";
import {dispatchPinoriaItemTransport} from "../src/transport/ho/pinoria-item-transport";
import type {BoAccessRequest} from "../src/transport/bo/bo-transport";

const db=env.DB,ctx=()=>createRequestContext("development");
const png=new Uint8Array([137,80,78,71,13,10,26,10]).buffer;
let founder:ReturnType<typeof principal>;
function principal(id:string){return{userId:id as never,staffMemberId:null,
  externalProvider:"local_password" as const,externalSubject:"local-password:"+id,email:"pap1226-set-founder@pino.invalid"};}
async function call(request:BoAccessRequest){
 const context={...ctx(),actor:{actorType:"user" as const,actorId:founder.userId,
   subject:founder.externalSubject,email:founder.email}};
 try{
  const response=await dispatchPinoriaItemTransport(env,context,new AccessService(db),founder,request);
  return response??{status:404,body:{error:{code:"NOT_FOUND"}}};
 }catch(e){if(e instanceof DomainError)return{status:e.httpStatus,body:{error:{code:e.code,message:e.message}}};throw e;}
}
beforeAll(async()=>{
 const boot=await ensureFounderBootstrap(db,ctx(),"pap1226-set-founder@pino.invalid");
 await ensurePermissionRegistry(db,ctx());
 founder=principal(boot.founderUserId);
});
describe("PAP-1226 / PNR-ITEM S2 SET HO transport",()=>{
 it("creates SET inside canonical Item, enforces published members, retains published projection and CAS",async()=>{
  const unique=createCanonicalId<"pinoria_item">().slice(-10);
  const make=async(slot:"HAIR"|"FACE"|"OUTFIT")=>{
    const upload=await call({method:"POST",path:"pinoria/items/uploads",
      idempotencyKey:`pap1226-set-upload-${unique}-${slot}`,
      body:{fileName:slot+".png",mimeType:"image/png",bytes:png}});
    expect(upload.status).toBe(201);
    const asset=(upload.body as {data:unknown}).data;
    const create=await call({method:"POST",path:"pinoria/items",
      idempotencyKey:`pap1226-set-member-${unique}-${slot}`,
      body:{key:`pap1226-set-${unique}-${slot.toLowerCase()}`,displayName:`SET ${slot}`,
        type:"WEARABLE",slot,asset,positionX:0,positionY:0,scale:1,rotationDegrees:null}});
    expect(create.status).toBe(201);
    const item=(create.body as {data:{id:string}}).data;
    const pub=await call({method:"POST",path:`pinoria/items/${item.id}/publish`,
      idempotencyKey:`pap1226-set-member-publish-${unique}-${slot}`,body:{expectedRevision:1}});
    expect(pub.status).toBe(200);return item.id;
  };
  const ids=[await make("HAIR"),await make("FACE"),await make("OUTFIT")];
  const shape={type:"SET",key:`pap1226-set-${unique}`,displayName:"S2 Starter",
    starterEligible:true,memberItemIds:ids,description:"Starter description"};
  const create={method:"POST",path:"pinoria/items",idempotencyKey:`pap1226-set-create-${unique}`,body:shape};
  const created=await call(create);expect(created.status).toBe(201);
  const set=(created.body as {data:{id:string;revision:number;type:string;members:unknown[]}}).data;
  expect(set).toMatchObject({revision:1,type:"SET",status:"DRAFT",description:"Starter description",memberCount:3,createdByUserId:founder.userId,updatedByUserId:founder.userId,history:[{revision:1,action:"CREATED",actorUserId:founder.userId}]});
  expect(set.members).toHaveLength(3);
  const replay=await call(create);expect(replay.status).toBe(201);
  expect(replay.body).toMatchObject({data:{id:set.id}});
  const pub=await call({method:"POST",path:`pinoria/items/${set.id}/publish`,
    idempotencyKey:`pap1226-set-publish-${unique}`,body:{expectedRevision:1}});
  expect(pub).toMatchObject({status:200,body:{data:{revision:2,status:"PUBLISHED",starterEligible:true}}});
  const first=(pub.body as {data:{members:{id:string}[]}}).data;
  expect(first.members.map(x=>x.id)).toEqual(ids);
  const listed=await call({method:"GET",path:"pinoria/items"});
  expect((listed.body as {data:{id:string;type:string}[]}).data.find(i=>i.id===set.id)).toMatchObject({type:"SET",starterEligible:true,memberCount:3,createdByUserId:founder.userId,updatedByUserId:founder.userId});

  const invalid=await call({method:"PATCH",path:`pinoria/items/${set.id}`,
    idempotencyKey:`pap1226-set-stage-short-${unique}`,body:{...shape,description:"Pending description",memberItemIds:ids.slice(0,2),expectedRevision:2}});
  expect(invalid).toMatchObject({status:200,body:{data:{status:"PUBLISHED",revision:3,description:"Starter description",pendingDraft:{revision:3,description:"Pending description"}}}});
  const unchanged=await call({method:"GET",path:`pinoria/items/${set.id}`});
  expect((unchanged.body as {data:{members:{id:string}[]}}).data.members.map(x=>x.id)).toEqual(ids);
  const denied=await call({method:"POST",path:`pinoria/items/${set.id}/publish`,
    idempotencyKey:`pap1226-set-bad-publish-${unique}`,body:{expectedRevision:3}});
  expect(denied.status).toBe(400);
  expect((await db.prepare("SELECT revision,published_membership_revision FROM pinoria_items WHERE id=?").bind(set.id).first<{revision:number;published_membership_revision:number}>())).toMatchObject({revision:3,published_membership_revision:1});
  const stage=await call({method:"PATCH",path:`pinoria/items/${set.id}`,
    idempotencyKey:`pap1226-set-stage-restored-${unique}`,body:{...shape,description:"Final description",expectedRevision:3}});
  expect(stage.status).toBe(200);
  const repub=await call({method:"POST",path:`pinoria/items/${set.id}/publish`,
    idempotencyKey:`pap1226-set-republish-${unique}`,body:{expectedRevision:4}});
  expect(repub).toMatchObject({status:200,body:{data:{revision:5,status:"PUBLISHED",description:"Final description",history:[{revision:5,action:"PUBLISHED"},{revision:4,action:"UPDATED"},{revision:3,action:"UPDATED"},{revision:2,action:"PUBLISHED"},{revision:1,action:"CREATED"}]}}});
  const current=(repub.body as {data:{members:{id:string}[];pendingDraft?:unknown}}).data;
  expect(current.members.map(x=>x.id)).toEqual(ids);
  expect(current.pendingDraft).toBeUndefined();
  const stale=await call({method:"PATCH",path:`pinoria/items/${set.id}`,
    idempotencyKey:`pap1226-set-stale-${unique}`,body:{...shape,expectedRevision:4}});
  expect(stale.status).toBe(409);
  const deniedDelete=await call({method:"POST",path:`pinoria/items/${set.id}/delete-draft`,idempotencyKey:"pap1983-published-"+unique,body:{expectedRevision:5}});
  expect(deniedDelete.status).toBe(409);
  const retired=await call({method:"POST",path:`pinoria/items/${set.id}/unpublish`,idempotencyKey:"pap1983-retire-"+unique,body:{expectedRevision:5}});
  expect(retired).toMatchObject({status:200,body:{data:{memberCount:3,status:"UNPUBLISHED"}}});
  expect(await call({method:"POST",path:`pinoria/items/${set.id}/delete-draft`,idempotencyKey:"pap1983-retired-"+unique,body:{expectedRevision:6}})).toMatchObject({status:409});
  const target=await call({method:"POST",path:"pinoria/items",idempotencyKey:"pap1983-target-"+unique,body:{...shape,key:shape.key+"-target"}});
  const targetId=(target.body as {data:{id:string}}).data.id;
  const ref=await call({method:"POST",path:"pinoria/items",idempotencyKey:"pap1983-ref-"+unique,body:{...shape,key:shape.key+"-ref",variantOfItemId:targetId}});
  expect(ref.status).toBe(201);
  expect(await call({method:"POST",path:`pinoria/items/${targetId}/delete-draft`,idempotencyKey:"pap1983-in-use-"+unique,body:{expectedRevision:1}})).toMatchObject({status:409});
  expect(await call({method:"GET",path:`pinoria/items/${targetId}`})).toMatchObject({status:200,body:{data:{revision:1,status:"DRAFT"}}});
  const draft=await call({method:"POST",path:"pinoria/items",idempotencyKey:"pap1983-draft-"+unique,body:{...shape,key:shape.key+"-delete"}});
  const doomed=(draft.body as {data:{id:string}}).data.id;
  const del={method:"POST",path:`pinoria/items/${doomed}/delete-draft`,idempotencyKey:"pap1983-delete-"+unique,body:{expectedRevision:1}};
  expect(await call({...del,body:{expectedRevision:2}})).toMatchObject({status:409});
  expect(await call(del)).toMatchObject({status:200,body:{data:{id:doomed,revision:2,deleted:true}}});
  expect(await call(del)).toMatchObject({status:200,body:{data:{id:doomed,revision:2,deleted:true}}});
  expect(await call({method:"POST",path:"pinoria/items",idempotencyKey:"pap1983-dead-target-"+unique,body:{...shape,key:shape.key+"-dead",variantOfItemId:doomed}})).toMatchObject({status:400});
  expect(await call({method:"GET",path:`pinoria/items/${doomed}`})).toMatchObject({status:404});
  const after=await call({method:"GET",path:"pinoria/items"});
  expect((after.body as {data:{id:string}[]}).data.some(i=>i.id===doomed)).toBe(false);
  expect(await db.prepare("SELECT count(*) n FROM pinoria_item_set_members WHERE set_item_id=?").bind(doomed).first()).toMatchObject({n:3});
  expect(await db.prepare("SELECT count(*) n FROM pinoria_item_revisions WHERE item_id=?").bind(doomed).first()).toMatchObject({n:2});
  expect(await call({method:"POST",path:`pinoria/items/${doomed}/publish`,idempotencyKey:"pap1983-republish-"+unique,body:{expectedRevision:2}})).toMatchObject({status:404});
 },30000);
});
