import { env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { executeBoAccessAsPrincipal, type BoAccessRequest } from "../src/transport/bo/bo-transport";
import { dispatchPinoriaItemTransport } from "../src/transport/ho/pinoria-item-transport";
import {dispatchHoPlsWishConfig} from "../src/transport/ho/pls-wish-config-transport";
import {CanonicalPublishedItemRarity} from "../src/modules/pinoria/application/pinoria-item-rarity";
import { DomainError } from "../src/platform/errors/domain-error";

const db=env.DB,ctx=()=>createRequestContext("development");
let founder:Awaited<ReturnType<typeof principal>>;
const png=new Uint8Array([137,80,78,71,13,10,26,10]).buffer;
beforeAll(async()=>{const boot=await ensureFounderBootstrap(db,ctx(),"pap1119-founder@pino.invalid");await ensurePermissionRegistry(db,ctx());founder=principal(boot.founderUserId,"pap1119-founder@pino.invalid");});
describe("PNR-ITEM/V1",()=>{
  it("replays migration 0148 into the D1 test database without legacy catalog coupling",async()=>{
    const tables=await db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('pinoria_items','pinoria_item_revisions','pinoria_item_command_receipts') ORDER BY name`).all<{name:string}>();
    expect(tables.results.map(row=>row.name)).toEqual(["pinoria_item_command_receipts","pinoria_item_revisions","pinoria_items"]);
    const sql=await db.prepare(`SELECT sql FROM sqlite_master WHERE type='table' AND name='pinoria_items'`).first<{sql:string}>();
    expect(sql?.sql).not.toContain("pinoria_wearable_variants");expect(sql?.sql).not.toContain("z_index");
  });
  it("keeps Item independent, revisioned, CAS protected and auditable",async()=>{
    const upload=await call(founder,{method:"POST",path:"pinoria/items/uploads",idempotencyKey:"pap1119-upload-a",body:{fileName:"item.png",mimeType:"image/png",bytes:png}});expect(upload.status).toBe(201);
    const asset=(upload.body as {data:unknown}).data;
    const create={method:"POST",path:"pinoria/items",idempotencyKey:"pap1119-create-a",body:{key:"pap1119-item-a",displayName:"PAP Item",type:"WEARABLE",slot:"HAIR",asset,positionX:0.2,positionY:-0.1,scale:1.25,rotationDegrees:null}} as const;
    const first=await call(founder,create);expect(first.status).toBe(201);const item=(first.body as {data:{id:string;revision:number;status:string}}).data;expect(item).toMatchObject({revision:1,status:"DRAFT"});
    const replay=await call(founder,create);expect(replay).toMatchObject({status:201,body:{data:{id:item.id,revision:1}}});
    const published=await call(founder,{method:"POST",path:`pinoria/items/${item.id}/publish`,idempotencyKey:"pap1119-publish-a",body:{expectedRevision:1}});expect(published).toMatchObject({status:200,body:{data:{status:"PUBLISHED",revision:2}}});
    const stale=await call(founder,{method:"POST",path:`pinoria/items/${item.id}/unpublish`,idempotencyKey:"pap1119-stale-a",body:{expectedRevision:1}});expect(stale.status).toBe(409);
    const unpublished=await call(founder,{method:"POST",path:`pinoria/items/${item.id}/unpublish`,idempotencyKey:"pap1119-unpublish-a",body:{expectedRevision:2}});expect(unpublished).toMatchObject({status:200,body:{data:{status:"UNPUBLISHED",revision:3}}});
    const revisions=await db.prepare(`SELECT action,revision FROM pinoria_item_revisions WHERE item_id=? ORDER BY revision`).bind(item.id).all<{action:string;revision:number}>();expect(revisions.results).toEqual([{action:"CREATED",revision:1},{action:"PUBLISHED",revision:2},{action:"UNPUBLISHED",revision:3}]);
    const audits=await db.prepare(`SELECT action FROM audit_events WHERE subject_id=? ORDER BY occurred_at,id`).bind(item.id).all<{action:string}>();expect(audits.results.map(x=>x.action)).toEqual(expect.arrayContaining(["PINORIA_ITEM_CREATED","PINORIA_ITEM_PUBLISHED","PINORIA_ITEM_UNPUBLISHED"]));
    const columns=await db.prepare(`PRAGMA table_info(pinoria_items)`).all<{name:string}>();expect(columns.results.map(x=>x.name)).not.toContain("z_index");
  });
  it("PAP-2935 pairs private FACE media with atomic draft and published revisions",async()=>{
    const fixture=(width:number,height:number)=>{const b=new Uint8Array(33);b.set([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82]);const v=new DataView(b.buffer);v.setUint32(16,width);v.setUint32(20,height);b[24]=8;b[25]=6;return b.buffer;};
    const upload=async(key:string,bytes:ArrayBuffer)=>{const r=await call(founder,{method:"POST",path:"pinoria/items/uploads",idempotencyKey:"pap2935-upload-"+key,body:{fileName:key+".png",mimeType:"image/png",bytes}});expect(r.status).toBe(201);return (r.body as {data:{key:string;mimeType:string;byteSize:number;sha256:string}}).data;};
    const open=await upload("open",fixture(540,540)),close=await upload("close",fixture(540,540)),replacement=await upload("replace",fixture(540,540)),wrong=await upload("wrong",fixture(2048,2048));
    const input={key:"pap2935-pair",displayName:"Close Eye QA",type:"WEARABLE",slot:"FACE",asset:open,positionX:0,positionY:0,scale:1,rotationDegrees:null};
    const create=(key:string,delta:Record<string,unknown>)=>call(founder,{method:"POST",path:"pinoria/items",idempotencyKey:"pap2935-"+key,body:{...input,...delta}});
    expect(await create("bad-slot",{slot:"HAIR",closeEyeAsset:close})).toMatchObject({status:400});
    expect(await create("bad-size",{closeEyeAsset:wrong})).toMatchObject({status:400});
    expect(await create("bad-provenance",{closeEyeAsset:{...close,sha256:"0".repeat(64)}})).toMatchObject({status:400});
    const created=await create("create",{closeEyeAsset:close});expect(created).toMatchObject({status:201,body:{data:{revision:1,closeEyeAsset:close}}});
    const id=(created.body as {data:{id:string}}).data.id;
    const path="pinoria/items/"+id;
    const get=(suffix="")=>call(founder,{method:"GET",path:path+suffix});
    const patch=(revision:number,key:string,delta:Record<string,unknown>)=>call(founder,{method:"PATCH",path,idempotencyKey:"pap2935-"+key,body:{...input,expectedRevision:revision,...delta}});
    const publish=(revision:number,key:string)=>call(founder,{method:"POST",path:path+"/publish",idempotencyKey:"pap2935-"+key,body:{expectedRevision:revision}});
    expect(await get("/close-eye-media")).toMatchObject({status:200,body:{data:{mimeType:"image/png",byteSize:33}}});
    expect(await get("/draft-close-eye-media")).toMatchObject({status:404});
    expect(await publish(1,"pub1")).toMatchObject({status:200,body:{data:{revision:2,closeEyeAsset:close}}});
    expect(await patch(2,"replace",{closeEyeAsset:replacement})).toMatchObject({status:200,body:{data:{revision:3,closeEyeAsset:close,pendingDraft:{closeEyeAsset:replacement}}}});
    expect(await patch(2,"stale",{closeEyeAsset:null})).toMatchObject({status:409});
    expect(await patch(3,"calibration-only",{positionX:.2})).toMatchObject({status:200,body:{data:{revision:4,closeEyeAsset:close,pendingDraft:{closeEyeAsset:replacement,positionX:.2}}}});
    expect(await get("/draft-close-eye-media")).toMatchObject({status:200});
    expect(await publish(3,"stale-publish")).toMatchObject({status:409});
    expect(await publish(4,"pub2")).toMatchObject({status:200,body:{data:{revision:5,closeEyeAsset:replacement,positionX:.2}}});
    expect(await patch(5,"clear",{closeEyeAsset:null})).toMatchObject({status:200,body:{data:{revision:6,closeEyeAsset:replacement,pendingDraft:{closeEyeAsset:null}}}});
    expect(await get("/draft-close-eye-media")).toMatchObject({status:404});
    expect(await publish(6,"pub3")).toMatchObject({status:200,body:{data:{revision:7}}});
    expect((await get()).body).not.toHaveProperty("data.closeEyeAsset");
    expect(await get("/close-eye-media")).toMatchObject({status:404});
    expect(await patch(7,"restore",{closeEyeAsset:close})).toMatchObject({status:200,body:{data:{revision:8,pendingDraft:{closeEyeAsset:close}}}});
    expect(await patch(8,"base-replace",{asset:wrong})).toMatchObject({status:200,body:{data:{revision:9,pendingDraft:{closeEyeAsset:null,asset:wrong}}}});
    expect(await publish(9,"pub4")).toMatchObject({status:200,body:{data:{revision:10,asset:wrong}}});
    expect((await get()).body).not.toHaveProperty("data.closeEyeAsset");
    const legacy=await create("legacy",{key:"pap2935-legacy"});
    expect(legacy.status).toBe(201);expect(legacy.body).not.toHaveProperty("data.closeEyeAsset");
  });

  it("PAP-2087 persists nullable rarity in the canonical revision ledger without changing effective published metadata",async()=>{
    const upload=await call(founder,{method:"POST",path:"pinoria/items/uploads",idempotencyKey:"pap2087-upload",body:{fileName:"rarity.png",mimeType:"image/png",bytes:png}});
    expect(upload.status).toBe(201);const asset=(upload.body as {data:unknown}).data;
    const input={key:"pap2087-rarity",displayName:"Rarity QA",type:"WEARABLE",slot:"HAIR",asset,positionX:0,positionY:0,scale:1,rotationDegrees:null};
    const created=await call(founder,{method:"POST",path:"pinoria/items",idempotencyKey:"pap2087-create",body:input});expect(created).toMatchObject({status:201,body:{data:{rarity:null,revision:1}}});const id=(created.body as {data:{id:string}}).data.id;
    const patch=(rev:number,key:string,delta:Record<string,unknown>)=>call(founder,{method:"PATCH",path:"pinoria/items/"+id,idempotencyKey:key,body:{...input,expectedRevision:rev,...delta}});
    const publish=(rev:number,key:string)=>call(founder,{method:"POST",path:"pinoria/items/"+id+"/publish",idempotencyKey:key,body:{expectedRevision:rev}});
    expect(await patch(1,"pap2087-invalid",{rarity:"5"})).toMatchObject({status:400});
    expect(await patch(1,"pap2087-three",{rarity:3})).toMatchObject({status:200,body:{data:{rarity:3,revision:2}}});
    expect(await publish(2,"pap2087-pub1")).toMatchObject({status:200,body:{data:{rarity:3,revision:3}}});
    const reader=new CanonicalPublishedItemRarity(db);
    const first=await db.prepare("SELECT id FROM pinoria_item_revisions WHERE item_id=? AND revision=3").bind(id).first<{id:string}>();
    expect(await reader.read(id,3,first!.id)).toBe(3);
    const wish=(path:string)=>call(founder,{method:"GET",path:"pinoria/pls-wish/config/"+path});
    const choices=await wish("items");expect(choices.status).toBe(200);expect((choices.body as {data:{itemId:string}[]}).data.find(i=>i.itemId===id)).toEqual({itemId:id,revision:3,name:"Rarity QA",itemType:"WEARABLE",status:"PUBLISHED",rarity:3});
    expect(await wish("item-preview/"+id+"/3")).toMatchObject({status:200,body:{data:{itemId:id,revision:3,name:"Rarity QA",mimeType:"image/png",byteSize:8,bytesBase64:btoa(String.fromCharCode(...new Uint8Array(png)))}}});
    expect(await wish("item-preview/"+id+"/2")).toMatchObject({status:404});
    const publishedRecord=await wish("item-record/"+id+"/3");expect(publishedRecord).toMatchObject({status:200,body:{data:{id,key:"pap2087-rarity",displayName:"Rarity QA",type:"WEARABLE",slot:"HAIR",status:"PUBLISHED",revision:3,rarity:3,positionX:0,positionY:0,scale:1,rotationDegrees:null,checkInItem:false,asset}}});
    expect(await wish("item-record/"+id+"/2")).toMatchObject({status:404});
    expect(await call(founder,{method:"POST",path:"pinoria/pls-wish/config/item-record/"+id+"/3",body:{}})).toMatchObject({status:405});
    expect(await call(founder,{method:"GET",path:"pinoria/pls-wish/config/item-record/"+id+"/3",resource:{centerId:createCanonicalId<"center">()}})).toMatchObject({status:400});
    expect((await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/pls-wish/config/item-record/"+id+"/3"},founder)).status).toBe(404);
    expect(await patch(3,"pap2087-five",{rarity:5,displayName:"Pending rename",positionX:.4})).toMatchObject({status:200,body:{data:{rarity:3,revision:4,pendingDraft:{rarity:5}}}});
    expect(await reader.read(id,3,first!.id)).toBeNull();
    const pendingChoices=await wish("items");expect(pendingChoices.status).toBe(200);expect((pendingChoices.body as {data:{itemId:string}[]}).data.some(i=>i.itemId===id)).toBe(false);
    expect(await wish("item-preview/"+id+"/3")).toMatchObject({status:200,body:{data:{revision:3,rarity:3}}});
    expect(await wish("item-preview/"+id+"/4")).toMatchObject({status:404});
    expect(await wish("item-record/"+id+"/3")).toEqual(publishedRecord);
    expect(await wish("item-record/"+id+"/4")).toMatchObject({status:404});
    expect(await patch(4,"pap2087-clear",{rarity:null})).toMatchObject({status:200,body:{data:{rarity:3,revision:5,pendingDraft:{rarity:null}}}});
    expect(await patch(5,"pap2087-omit",{})).toMatchObject({status:200,body:{data:{rarity:3,revision:6,pendingDraft:{rarity:null}}}});
    expect(await publish(5,"pap2087-stale")).toMatchObject({status:409});
    expect(await publish(6,"pap2087-pub2")).toMatchObject({status:200,body:{data:{rarity:null,revision:7}}});
    expect(await wish("item-record/"+id+"/3")).toEqual(publishedRecord);
    expect(await wish("item-record/"+id+"/7")).toMatchObject({status:200,body:{data:{id,revision:7,rarity:null,status:"PUBLISHED"}}});
    expect(await wish("item-record/"+id+"/9007199254740992")).toMatchObject({status:400});
    const list=await call(founder,{method:"GET",path:"pinoria/items"});expect((list.body as {data:{id:string;rarity:unknown}[]}).data.find(x=>x.id===id)?.rarity).toBeNull();
    const revisions=await db.prepare("SELECT snapshot_json FROM pinoria_item_revisions WHERE item_id=? ORDER BY revision").bind(id).all<{snapshot_json:string}>();expect(revisions.results.map(x=>(JSON.parse(x.snapshot_json) as {rarity:unknown}).rarity)).toEqual([null,3,3,5,null,null,null]);
  });
  it("PAP-2073 keeps Check-in Item draft and effective published flag separate",async()=>{
    const upload=await call(founder,{method:"POST",path:"pinoria/items/uploads",idempotencyKey:"pap2073-upload",body:{fileName:"checkin.png",mimeType:"image/png",bytes:png}});
    expect(upload.status).toBe(201);const asset=(upload.body as {data:unknown}).data;
    const input={key:"pap2073-checkin",displayName:"Check in QA",type:"WEARABLE",slot:"HAIR",asset,positionX:0,positionY:0,scale:1,rotationDegrees:null};
    const created=await call(founder,{method:"POST",path:"pinoria/items",idempotencyKey:"pap2073-create",body:input});expect(created).toMatchObject({status:201,body:{data:{status:"DRAFT",checkInItem:false,revision:1}}});const id=(created.body as {data:{id:string}}).data.id;
    const patch=(rev:number,key:string,delta:Record<string,unknown>)=>call(founder,{method:"PATCH",path:"pinoria/items/"+id,idempotencyKey:key,body:{...input,expectedRevision:rev,...delta}});
    const publish=(rev:number,key:string)=>call(founder,{method:"POST",path:"pinoria/items/"+id+"/publish",idempotencyKey:key,body:{expectedRevision:rev}});
    expect(await publish(1,"pap2073-publish1")).toMatchObject({status:200,body:{data:{checkInItem:false,revision:2}}});
    expect(await patch(2,"pap2073-invalid",{checkInItem:null})).toMatchObject({status:400});
    expect(await patch(2,"pap2073-on",{checkInItem:true})).toMatchObject({status:200,body:{data:{checkInItem:false,revision:3,pendingDraft:{checkInItem:true}}}});
    expect(await patch(3,"pap2073-omit",{})).toMatchObject({status:200,body:{data:{checkInItem:false,revision:4,pendingDraft:{checkInItem:true}}}});
    expect(await publish(3,"pap2073-stale")).toMatchObject({status:409});
    expect(await publish(4,"pap2073-publish2")).toMatchObject({status:200,body:{data:{checkInItem:true,revision:5}}});
    expect(await patch(5,"pap2073-off",{checkInItem:false})).toMatchObject({status:200,body:{data:{checkInItem:true,revision:6,pendingDraft:{checkInItem:false}}}});
    expect(await publish(6,"pap2073-publish3")).toMatchObject({status:200,body:{data:{checkInItem:false,revision:7}}});
    const row=await db.prepare("SELECT check_in_item FROM pinoria_items WHERE id=?").bind(id).first<{check_in_item:number}>();expect(row?.check_in_item).toBe(0);
    const revisions=await db.prepare("SELECT snapshot_json FROM pinoria_item_revisions WHERE item_id=? ORDER BY revision").bind(id).all<{snapshot_json:string}>();expect(revisions.results.map(x=>(JSON.parse(x.snapshot_json) as {checkInItem?:unknown}).checkInItem)).toEqual([false,false,true,true,true,false,false]);
  });
  it("PAP-1196 preserves published snapshot while edits stage a CAS-protected draft revision",async()=>{
    const upload=await call(founder,{method:"POST",path:"pinoria/items/uploads",idempotencyKey:"pap1196-upload",body:{fileName:"published.png",mimeType:"image/png",bytes:png}});
    expect(upload.status).toBe(201);const asset=(upload.body as {data:unknown}).data;
    const input={key:"pap1196-published",displayName:"Published",type:"WEARABLE",slot:"HAIR",asset,positionX:0,positionY:0,scale:1,rotationDegrees:null};
    const created=await call(founder,{method:"POST",path:"pinoria/items",idempotencyKey:"pap1196-create",body:input});
    expect(created.status).toBe(201);const id=(created.body as {data:{id:string}}).data.id;
    const first=await call(founder,{method:"POST",path:`pinoria/items/${id}/publish`,idempotencyKey:"pap1196-initial-publish",body:{expectedRevision:1}});
    expect(first.status).toBe(200);
    const draftInput={...input,positionX:.36,positionY:-.24,scale:1.3};
    const staged=await call(founder,{method:"PATCH",path:`pinoria/items/${id}`,idempotencyKey:"pap1196-pending-draft",body:{...draftInput,expectedRevision:2}});
    expect(staged).toMatchObject({status:200,body:{data:{status:"PUBLISHED",revision:3,positionX:0,positionY:0,pendingDraft:{status:"DRAFT",positionX:.36,positionY:-.24,revision:3}}}});
    const read=await call(founder,{method:"GET",path:`pinoria/items/${id}`});
    expect(read).toMatchObject({status:200,body:{data:{status:"PUBLISHED",positionX:0,asset,pendingDraft:{positionX:.36,asset}}}});
    for(const kind of ["media","draft-media"]){
      const media=await call(founder,{method:"GET",path:`pinoria/items/${id}/${kind}`});
      expect(media.status).toBe(200);
      const data=(media.body as {data:{mimeType:string;byteSize:number;bytesBase64:string}}).data;
      expect(data).toMatchObject({mimeType:"image/png",byteSize:8});
      expect(atob(data.bytesBase64)).toHaveLength(8);
    }
    const list=await call(founder,{method:"GET",path:"pinoria/items"});
    const listItem=(list.body as {data:{id:string;positionX:number}[]}).data.find(row=>row.id===id);
    expect(listItem?.positionX).toBe(0);
    expect((await call(founder,{method:"POST",path:`pinoria/items/${id}/unpublish`,idempotencyKey:"pap1196-pending-unpublish",body:{expectedRevision:3}})).status).toBe(409);
    expect((await call(founder,{method:"POST",path:`pinoria/items/${id}/publish`,idempotencyKey:"pap1196-stale-publish",body:{expectedRevision:2}})).status).toBe(409);
    const published=await call(founder,{method:"POST",path:`pinoria/items/${id}/publish`,idempotencyKey:"pap1196-republish",body:{expectedRevision:3}});
    expect(published).toMatchObject({status:200,body:{data:{status:"PUBLISHED",revision:4,positionX:.36,positionY:-.24,scale:1.3}}});
    expect((published.body as {data:{pendingDraft?:unknown}}).data.pendingDraft).toBeUndefined();
    const revisions=await db.prepare("SELECT action,revision FROM pinoria_item_revisions WHERE item_id=? ORDER BY revision").bind(id).all<{action:string;revision:number}>();
    expect(revisions.results).toEqual([{action:"CREATED",revision:1},{action:"PUBLISHED",revision:2},{action:"UPDATED",revision:3},{action:"PUBLISHED",revision:4}]);
    const replay=await call(founder,{method:"POST",path:`pinoria/items/${id}/publish`,idempotencyKey:"pap1196-republish",body:{expectedRevision:3}});
    expect(replay.status).toBe(200);
  });
  it("PAP-1226 Variant uses real HO transport with draft/published CAS, cycle denial and explicit clear",async()=>{
    const upload=async(label:string)=>{
      const response=await call(founder,{method:"POST",path:"pinoria/items/uploads",idempotencyKey:"pap1226-upload-"+label,body:{fileName:label+".png",mimeType:"image/png",bytes:png}});
      expect(response.status).toBe(201);return (response.body as {data:unknown}).data;
    };
    const make=async(label:string,asset:unknown)=>{
      const body={key:"pap1226-"+label,displayName:"S2 "+label,type:"WEARABLE",slot:"HAIR",asset,positionX:0,positionY:0,scale:1,rotationDegrees:null};
      const response=await call(founder,{method:"POST",path:"pinoria/items",idempotencyKey:"pap1226-create-"+label,body});
      expect(response.status).toBe(201);
      const id=(response.body as {data:{id:string}}).data.id;
      const published=await call(founder,{method:"POST",path:"pinoria/items/"+id+"/publish",idempotencyKey:"pap1226-publish-"+label,body:{expectedRevision:1}});
      expect(published.status).toBe(200);
      return{id,body};
    };
    const root=await make("root",await upload("root"));
    const child=await make("child",await upload("child"));
    const staged=await call(founder,{method:"PATCH",path:"pinoria/items/"+child.id,idempotencyKey:"pap1226-link",body:{...child.body,expectedRevision:2,variantOfItemId:root.id}});
    expect(staged).toMatchObject({status:200,body:{data:{revision:3,status:"PUBLISHED",variantOfItemId:null,pendingDraft:{variantOfItemId:root.id}}}});
    const visible=await call(founder,{method:"GET",path:"pinoria/items/"+child.id});
    expect(visible).toMatchObject({status:200,body:{data:{variantOfItemId:null,pendingDraft:{variantOfItemId:root.id}}}});
    const commit=await call(founder,{method:"POST",path:"pinoria/items/"+child.id+"/publish",idempotencyKey:"pap1226-publish-link",body:{expectedRevision:3}});
    expect(commit).toMatchObject({status:200,body:{data:{revision:4,variantOfItemId:root.id}}});
    const loop=await call(founder,{method:"PATCH",path:"pinoria/items/"+root.id,idempotencyKey:"pap1226-cycle",body:{...root.body,expectedRevision:2,variantOfItemId:child.id}});
    expect(loop.status).toBe(409);
    const invalid=await call(founder,{method:"PATCH",path:"pinoria/items/"+child.id,idempotencyKey:"pap1226-missing",body:{...child.body,expectedRevision:4,variantOfItemId:createCanonicalId<"pinoria_item">()}});
    expect(invalid.status).toBe(400);
    const cleared=await call(founder,{method:"PATCH",path:"pinoria/items/"+child.id,idempotencyKey:"pap1226-clear",body:{...child.body,expectedRevision:4,variantOfItemId:null}});
    expect(cleared).toMatchObject({status:200,body:{data:{revision:5,variantOfItemId:root.id,pendingDraft:{variantOfItemId:null}}}});
    const final=await call(founder,{method:"POST",path:"pinoria/items/"+child.id+"/publish",idempotencyKey:"pap1226-publish-clear",body:{expectedRevision:5}});
    expect(final).toMatchObject({status:200,body:{data:{revision:6,variantOfItemId:null}}});
    const row=await db.prepare("SELECT variant_of_item_id,revision FROM pinoria_items WHERE id=?").bind(child.id).first<{variant_of_item_id:string|null;revision:number}>();
    expect(row).toMatchObject({variant_of_item_id:null,revision:6});
  });
  it("refuses publication when an uploaded R2 asset has disappeared",async()=>{
    const upload=await call(founder,{method:"POST",path:"pinoria/items/uploads",idempotencyKey:"pap1119-upload-removed",body:{fileName:"removed.png",mimeType:"image/png",bytes:png}});
    expect(upload.status).toBe(201);
    const asset=(upload.body as {data:{key:string;mimeType:string;byteSize:number;sha256:string}}).data;
    const draft=await call(founder,{method:"POST",path:"pinoria/items",idempotencyKey:"pap1119-create-removed",body:{key:"pap1119-item-removed",displayName:"Removed asset",type:"WEARABLE",slot:"HAIR",asset,positionX:0,positionY:0,scale:1,rotationDegrees:null}});
    expect(draft.status).toBe(201);
    const item=(draft.body as {data:{id:string}}).data;
    await env.MEDIA.delete(asset.key);
    const denied=await call(founder,{method:"POST",path:"pinoria/items/"+item.id+"/publish",idempotencyKey:"pap1119-publish-removed",body:{expectedRevision:1}});
    expect(denied.status).toBe(400);
    expect((await call(founder,{method:"GET",path:"pinoria/items/"+item.id})).body).toMatchObject({data:{status:"DRAFT",revision:1}});
  });
  it("PAP-1057 denies non-Founder HO even with Item manage/view grants",async()=>{
    const userId=createCanonicalId<"access_user">(),email="pap1119-actor-"+userId.slice(-8)+"@pino.invalid",at=new Date().toISOString();
    await db.prepare("INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)").bind(userId,at,at).run();
    const access=new AccessService(db);
    const roleId=await access.createRole(ctx(),founder,{roleKey:"pap1119-item-"+userId.slice(-8),displayName:"Item test actor",permissionKeys:["pinoria.item.view","pinoria.item.manage","pinoria.wish.config.view"]});
    await access.assignRole(ctx(),founder,{userId,roleId,scopeType:"GLOBAL",scopeId:null});
    const request={method:"POST",path:"pinoria/items/uploads",idempotencyKey:"pap1119-shared-upload-key",body:{fileName:"same.png",mimeType:"image/png",bytes:png}};
    const first=await call(founder,request),second=await call(principal(userId,email),request);
    expect(first.status).toBe(201);
    expect(second.status).toBe(403);
    expect((await call(principal(userId,email),{method:"GET",path:"pinoria/items"})).status).toBe(403);
    expect((await call(principal(userId,email),{method:"GET",path:"pinoria/pls-wish/config/item-record/"+createCanonicalId<"pinoria_item">()+"/3"})).status).toBe(403);
    expect((await call(principal(userId,email),{method:"GET",path:"pinoria/items/"+createCanonicalId<"pinoria_item">()})).status).toBe(403);
  });
  it("denies BO entry-only users and rejects invalid asset provenance",async()=>{
    const userId=createCanonicalId<"access_user">(),email=`pap1119-denied-${userId.slice(-8)}@pino.invalid`,at=new Date().toISOString();
    await db.prepare(`INSERT INTO access_users(id,status,created_at,updated_at) VALUES(?,'active',?,?)`).bind(userId,at,at).run();
    const access=new AccessService(db),roleId=await access.createRole(ctx(),founder,{roleKey:`pap1119-entry-${userId.slice(-8)}`,displayName:"PAP 1119 entry",permissionKeys:["team.bo.access"]});await access.assignRole(ctx(),founder,{userId,roleId,scopeType:"GLOBAL",scopeId:null});
    expect((await call(principal(userId,email),{method:"GET",path:"pinoria/items"})).status).toBe(403);
    expect((await call(principal(userId,email),{method:"GET",path:"pinoria/pls-wish/config/item-record/"+createCanonicalId<"pinoria_item">()+"/3"})).status).toBe(403);
    // Same Item routes MUST NOT be reachable through BO Core binding, even for Founder.
    expect((await executeBoAccessAsPrincipal(env,{method:"GET",path:"pinoria/items"},founder)).status).toBe(404);
    expect((await call(founder,{method:"POST",path:"pinoria/items",idempotencyKey:"pap1119-bad-asset",body:{key:"bad-item",displayName:"Bad",type:"WEARABLE",slot:"HAIR",asset:{key:"pinoria/item/uploads/missing.png",mimeType:"image/png",byteSize:8,sha256:"0".repeat(64)},positionX:0,positionY:0,scale:1,rotationDegrees:null}})).status).toBe(400);
  });
});
function principal(userId:string,email:string){return{userId:userId as never,staffMemberId:null,externalProvider:"local_password" as const,externalSubject:`local-password:${userId}`,email};}
async function call(actor:Awaited<ReturnType<typeof principal>>,request:BoAccessRequest){
  const context={...ctx(),actor:{actorType:"user" as const,actorId:actor.userId,subject:actor.externalSubject,email:actor.email}};
  try {
    const access=new AccessService(env.DB);
    const response=await dispatchHoPlsWishConfig(env,context,access,actor,request)??await dispatchPinoriaItemTransport(env,context,access,actor,request);
    return response??{status:404,body:{error:{code:"NOT_FOUND"}}};
  }catch(error){
    if(error instanceof DomainError)return {status:error.httpStatus,body:{error:{code:error.code,message:error.message}}};
    throw error;
  }
}
