import { env } from "cloudflare:test";
import { canonicalStudentFixtureStatements } from "./helpers/canonical-person-actor-fixtures";
import { beforeAll, describe, expect, it } from "vitest";
import { createRequestContext } from "../src/app/request-context";
import { PinoriaWorldService } from "../src/modules/pinoria/application/pinoria-world-service";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const db=env.DB,now="2026-10-03T08:00:00.000Z",actorId=createCanonicalId<"access_user">();
const context={...createRequestContext("development"),actor:{actorType:"user" as const,actorId,subject:"pinoria-world-v1-test",email:"pinoria-world@test.invalid"}};
let seq=0;
function key(prefix:string){seq+=1;return `${prefix}-${seq}`;}
function worldAsset(label:string,ext:"png"|"webm"="png"){const hex=Array.from(new TextEncoder().encode(label),byte=>byte.toString(16).padStart(2,"0")).join("").padEnd(64,"0").slice(0,64);return `pinoria/world/uploads/${hex}.${ext}`;}
async function learner(name:string){
  const id=createCanonicalId<"student_profile">();
  await db.batch(canonicalStudentFixtureStatements(db,{
    studentProfileId:id, fullName:name, birthYear:2018, birthPrecision:"YEAR_ONLY", createdAt:now,
  }).statements);
  const characterId=createCanonicalId<"pinoria_character">();
  await db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version,pinoria_self_id) VALUES(?,?,NULL,?,?,?,1,NULL)`).bind(characterId,id,JSON.stringify({hair:"pinoria/test/hair.png",face:"pinoria/test/face.png",outfit:"pinoria/test/outfit.png"}),now,now).run();
  return id;
}

beforeAll(async()=>{
  await db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).bind(actorId,now,now).run();
});

describe("Pinoria World V1 foundation",()=>{
  it("creates Scene with exactly one mandatory Character layer and keeps media progression separate",async()=>{
    const service=new PinoriaWorldService(db,()=>new Date(now));
    const world=await service.createWorld(context,actorId,{key:key("chroma-sea"),displayName:"Chroma Sea",descriptionText:"Summer V1",worldType:"SUMMER",metadata:{season:"summer"}});
    const scene=await service.createScene(context,world.id,{expectedWorldVersion:world.version,key:key("prism-shore"),displayName:"Prism Shore",canvasWidth:1920,canvasHeight:1080,baseAssetKey:worldAsset("prism/base"),character:{positionY:18,zIndex:30}});
    const character=scene.layers.find(layer=>layer.kind==="CHARACTER");
    expect(character).toMatchObject({key:"character",displayName:"Character",kind:"CHARACTER",mediaType:null,assetKey:null,anchor:"BOTTOM_CENTER",enabled:true,positionY:18,zIndex:30});
    expect(scene.layers.filter(layer=>layer.kind==="CHARACTER")).toHaveLength(1);
    const refreshed=(await service.catalog()).worlds.find(item=>item.id===world.id)!;
    await expect(service.createScene(context,world.id,{expectedWorldVersion:refreshed.version,key:key("bad-base"),displayName:"Bad Base",canvasWidth:1920,canvasHeight:1080,baseAssetKey:"arbitrary/video.webm"})).rejects.toMatchObject({code:"PLATFORM_INVALID_INPUT"});

    const media=await service.createMediaLayer(context,scene.id,{expectedSceneVersion:scene.version,key:key("coral-bloom"),displayName:"Coral Bloom",mediaType:"PNG",assetKey:worldAsset("prism/coral"),positionX:-12,positionY:20,zIndex:20});
    expect(media).toMatchObject({kind:"MEDIA",mediaType:"PNG",enabled:true});
    await expect(service.deleteLayer(context,character!.id,character!.version)).rejects.toMatchObject({code:"PLATFORM_INVALID_INPUT"});
    const moved=await service.updateLayer(context,character!.id,{expectedVersion:character!.version,positionX:3,positionY:16,scale:1.1,zIndex:32});
    expect(moved).toMatchObject({kind:"CHARACTER",positionX:3,positionY:16,scale:1.1,zIndex:32});
  });

  it("supports multiple WorldInstances while atomically keeping at most one LIVE",async()=>{
    const service=new PinoriaWorldService(db,()=>new Date(now)),studentId=await learner("World Instance Learner");
    const world=await service.createWorld(context,actorId,{key:key("verdara"),displayName:"Verdara",worldType:"CORE"});
    const scene=await service.createScene(context,world.id,{expectedWorldVersion:world.version,key:key("moss-gate"),displayName:"Moss Gate",canvasWidth:1920,canvasHeight:1080,baseAssetKey:worldAsset("verdara/base")});
    const layer=await service.createMediaLayer(context,scene.id,{expectedSceneVersion:scene.version,key:key("waterfall"),displayName:"Waterfall",mediaType:"WEBM",assetKey:worldAsset("verdara/waterfall","webm"),posterAssetKey:worldAsset("verdara/waterfall"),zIndex:40});
    const first=await service.grantWorld(context,actorId,studentId,world.id,"Verdara · 2026");
    const second=await service.grantWorld(context,actorId,studentId,world.id,"Verdara · 2027");
    expect(first.status).toBe("INACTIVE");expect(second.status).toBe("INACTIVE");
    expect(first.sceneAccess[scene.id]).toBe(false);
    await service.setSceneAccess(context,actorId,first.id,scene.id,true);
    expect((await service.instance(first.id)).sceneAccess[scene.id]).toBe(true);
    await service.setLayerUnlock(context,actorId,first.id,layer.id,true);
    const firstLive=await service.setLive(context,actorId,first.id);expect(firstLive.status).toBe("LIVE");
    const secondLive=await service.setLive(context,actorId,second.id);expect(secondLive.status).toBe("LIVE");
    const rows=(await db.prepare(`SELECT id,status FROM pinoria_world_instances WHERE student_profile_id=? ORDER BY id`).bind(studentId).all<{id:string;status:string}>()).results;
    expect(rows.filter(row=>row.status==="LIVE")).toHaveLength(1);
    expect(rows.find(row=>row.id===first.id)?.status).toBe("INACTIVE");
    expect((await service.instance(first.id)).unlockedLayerIds).toContain(layer.id);
  });

  it("fails closed when instance lifecycle changes before a protected command batch",async()=>{
    const service=new PinoriaWorldService(db,()=>new Date(now)),studentId=await learner("World Lifecycle Race Learner");
    const world=await service.createWorld(context,actorId,{key:key("race-world"),displayName:"Race World",worldType:"CORE"});
    const scene=await service.createScene(context,world.id,{expectedWorldVersion:world.version,key:key("race-scene"),displayName:"Race Scene",canvasWidth:1920,canvasHeight:1080,baseAssetKey:worldAsset("race/base")});
    const granted=await service.grantWorld(context,actorId,studentId,world.id);
    const token=createCanonicalId<"pinoria_world_write_token">();
    await db.prepare(`UPDATE pinoria_world_instances SET status='REVOKED',revoked_at=?,version=version+1 WHERE id=?`).bind(now,granted.id).run();
    await expect(db.batch([
      db.prepare(`INSERT INTO pinoria_world_write_assertions(write_token,subject_kind,subject_id,expected_version) VALUES(?,?,?,?)`).bind(token,"INSTANCE_ACTIVE",granted.id,granted.version),
      db.prepare(`UPDATE pinoria_world_instance_scene_states SET accessible=1 WHERE world_instance_id=? AND scene_id=?`).bind(granted.id,scene.id),
      db.prepare(`DELETE FROM pinoria_world_write_assertions WHERE write_token=?`).bind(token),
    ])).rejects.toThrow(/PINORIA_WORLD_STALE/);
    expect(await db.prepare(`SELECT accessible FROM pinoria_world_instance_scene_states WHERE world_instance_id=? AND scene_id=?`).bind(granted.id,scene.id).first<{accessible:number}>()).toMatchObject({accessible:0});
    const auditsBefore=Number((await db.prepare(`SELECT COUNT(*) count FROM audit_events WHERE subject_id=? AND action='PINORIA_WORLD_INSTANCE_SET_LIVE'`).bind(granted.id).first<{count:number}>())?.count??0);
    await expect(service.setLive(context,actorId,granted.id)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
    const auditsAfter=Number((await db.prepare(`SELECT COUNT(*) count FROM audit_events WHERE subject_id=? AND action='PINORIA_WORLD_INSTANCE_SET_LIVE'`).bind(granted.id).first<{count:number}>())?.count??0);
    expect(auditsAfter).toBe(auditsBefore);
  });

  it("definition evolution exposes new media as locked while preserving old instance state and current Character projection",async()=>{
    const service=new PinoriaWorldService(db,()=>new Date(now)),studentId=await learner("World Evolution Learner");
    const world=await service.createWorld(context,actorId,{key:key("ember"),displayName:"Ember Valley",worldType:"CORE"});
    const scene=await service.createScene(context,world.id,{expectedWorldVersion:world.version,key:key("ember-entry"),displayName:"Entry",canvasWidth:1920,canvasHeight:1080,baseAssetKey:worldAsset("ember/base")});
    const a=await service.createMediaLayer(context,scene.id,{expectedSceneVersion:scene.version,key:key("layer-a"),displayName:"Layer A",mediaType:"PNG",assetKey:worldAsset("ember/a")});
    const granted=await service.grantWorld(context,actorId,studentId,world.id);
    await service.setLayerUnlock(context,actorId,granted.id,a.id,true);
    const refreshedScene=(await service.catalog()).worlds.find(item=>item.id===world.id)!.scenes[0]!;
    const c=await service.createMediaLayer(context,refreshedScene.id,{expectedSceneVersion:refreshedScene.version,key:key("layer-c"),displayName:"Layer C",mediaType:"PNG",assetKey:worldAsset("ember/c")});
    const detail=await service.instance(granted.id);
    expect(detail.unlockedLayerIds).toContain(a.id);expect(detail.unlockedLayerIds).not.toContain(c.id);
    expect(detail.world.scenes[0]!.layers.some(layer=>layer.id===c.id)).toBe(true);
    expect(detail.character).toMatchObject({config:{hair:"pinoria/test/hair.png",face:"pinoria/test/face.png",outfit:"pinoria/test/outfit.png"},wardRender:{mode:"LAYERED",webmAssetKey:null}});
    expect(detail.world.scenes[0]!.layers.filter(layer=>layer.kind==="CHARACTER")).toHaveLength(1);
  });

  it("revoke preserves state, reactivation returns INACTIVE, and Founder hard delete removes the instance",async()=>{
    const service=new PinoriaWorldService(db,()=>new Date(now)),studentId=await learner("World Revoke Learner");
    const world=await service.createWorld(context,actorId,{key:key("revoke-world"),displayName:"Revoke World",worldType:"SPECIAL"});
    await service.createScene(context,world.id,{expectedWorldVersion:world.version,key:key("revoke-scene"),displayName:"Scene",canvasWidth:1920,canvasHeight:1080,baseAssetKey:worldAsset("revoke/base")});
    const granted=await service.grantWorld(context,actorId,studentId,world.id);await service.setLive(context,actorId,granted.id);
    const revoked=await service.revoke(context,actorId,granted.id);expect(revoked.status).toBe("REVOKED");expect(await service.liveForStudent(studentId)).toBeNull();
    await expect(service.setLive(context,actorId,granted.id)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
    const active=await service.reactivate(context,actorId,granted.id);expect(active.status).toBe("INACTIVE");
    expect(await service.deleteInstance(context,granted.id)).toMatchObject({deleted:true});
    await expect(service.instance(granted.id)).rejects.toMatchObject({code:"PLATFORM_NOT_FOUND"});
  });

  it("media PATCH preserves enabled state when enabled is omitted and rejects cross-World relock",async()=>{
    const service=new PinoriaWorldService(db,()=>new Date(now)),studentId=await learner("World Guard Learner");
    const worldA=await service.createWorld(context,actorId,{key:key("guard-a"),displayName:"Guard A",worldType:"CORE"});
    const sceneA=await service.createScene(context,worldA.id,{expectedWorldVersion:worldA.version,key:key("guard-a-scene"),displayName:"A",canvasWidth:1920,canvasHeight:1080,baseAssetKey:worldAsset("guard/a-base")});
    const layerA=await service.createMediaLayer(context,sceneA.id,{expectedSceneVersion:sceneA.version,key:key("guard-a-layer"),displayName:"A layer",mediaType:"PNG",assetKey:worldAsset("guard/a"),enabled:false});
    const patched=await service.updateLayer(context,layerA.id,{expectedVersion:layerA.version,positionX:2,positionY:3,scale:1,zIndex:22});
    expect(patched.enabled).toBe(false);
    const instanceA=await service.grantWorld(context,actorId,studentId,worldA.id);
    const worldB=await service.createWorld(context,actorId,{key:key("guard-b"),displayName:"Guard B",worldType:"CORE"});
    const sceneB=await service.createScene(context,worldB.id,{expectedWorldVersion:worldB.version,key:key("guard-b-scene"),displayName:"B",canvasWidth:1920,canvasHeight:1080,baseAssetKey:worldAsset("guard/b-base")});
    const layerB=await service.createMediaLayer(context,sceneB.id,{expectedSceneVersion:sceneB.version,key:key("guard-b-layer"),displayName:"B layer",mediaType:"PNG",assetKey:worldAsset("guard/b")});
    await expect(service.setLayerUnlock(context,actorId,instanceA.id,layerB.id,false)).rejects.toMatchObject({code:"PLATFORM_INVALID_INPUT"});
  });

  it("Founder Scene delete cascades its required Character layer without weakening direct Character delete guard",async()=>{
    const service=new PinoriaWorldService(db,()=>new Date(now));
    const world=await service.createWorld(context,actorId,{key:key("scene-delete"),displayName:"Scene Delete",worldType:"SPECIAL"});
    const scene=await service.createScene(context,world.id,{expectedWorldVersion:world.version,key:key("scene-delete-one"),displayName:"Delete Me",canvasWidth:1920,canvasHeight:1080,baseAssetKey:worldAsset("delete-scene/base")});
    const character=scene.layers.find(layer=>layer.kind==="CHARACTER")!;
    await expect(service.deleteLayer(context,character.id,character.version)).rejects.toMatchObject({code:"PLATFORM_INVALID_INPUT"});
    expect(await service.deleteScene(context,scene.id,scene.version)).toMatchObject({deleted:true});
    expect(await db.prepare(`SELECT COUNT(*) count FROM pinoria_world_scene_layers WHERE id=?`).bind(character.id).first<{count:number}>()).toMatchObject({count:0});
  });

  it("Founder force-delete can remove a referenced World while normal delete fails closed",async()=>{
    const service=new PinoriaWorldService(db,()=>new Date(now)),studentId=await learner("World Delete Learner");
    const world=await service.createWorld(context,actorId,{key:key("delete-world"),displayName:"Delete World",worldType:"OTHER"});
    const scene=await service.createScene(context,world.id,{expectedWorldVersion:world.version,key:key("delete-scene"),displayName:"Delete Scene",canvasWidth:1920,canvasHeight:1080,baseAssetKey:worldAsset("delete/base")});
    await service.grantWorld(context,actorId,studentId,world.id);
    const currentWorld=(await service.catalog()).worlds.find(item=>item.id===world.id)!;
    await expect(service.deleteWorld(context,world.id,currentWorld.version,false)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
    expect(await service.deleteWorld(context,world.id,currentWorld.version,true)).toMatchObject({deleted:true,force:true});
    expect(await db.prepare(`SELECT COUNT(*) count FROM pinoria_world_scenes WHERE id=?`).bind(scene.id).first<{count:number}>()).toMatchObject({count:0});
  });

  it("database rejects a Scene that does not materialize its required Character layer",async()=>{
    const service=new PinoriaWorldService(db,()=>new Date(now));
    const world=await service.createWorld(context,actorId,{key:key("character-floor"),displayName:"Character Floor",worldType:"SPECIAL"});
    const sceneId=createCanonicalId<"pinoria_world_scene">();
    await expect(db.prepare(`INSERT INTO pinoria_world_scenes(id,world_id,character_layer_id,scene_key,display_name,description_text,sort_order,status,canvas_width,canvas_height,base_asset_key,metadata_json,created_at,updated_at,version) VALUES(?,?,?,?,?,'',0,'ACTIVE',1920,1080,?,'{}',?,?,1)`).bind(sceneId,world.id,sceneId,key("orphan-scene"),"Orphan Scene",worldAsset("orphan/base"),now,now).run()).rejects.toThrow();
    expect(await db.prepare(`SELECT COUNT(*) count FROM pinoria_world_scenes WHERE id=?`).bind(sceneId).first<{count:number}>()).toMatchObject({count:0});
    const valid=await service.createScene(context,world.id,{expectedWorldVersion:world.version,key:key("valid-scene"),displayName:"Valid Scene",canvasWidth:1920,canvasHeight:1080,baseAssetKey:worldAsset("valid/base")});
    expect(valid.layers.filter(layer=>layer.kind==="CHARACTER")).toHaveLength(1);
    expect(valid.layers.find(layer=>layer.kind==="CHARACTER")?.id).toBe(valid.id);
  });

  it("stale CAS assertion rolls back child writes and concurrent versioned commands have one winner",async()=>{
    const service=new PinoriaWorldService(db,()=>new Date(now));
    const world=await service.createWorld(context,actorId,{key:key("cas-world"),displayName:"CAS World",worldType:"CORE"});
    const scene=await service.createScene(context,world.id,{expectedWorldVersion:world.version,key:key("cas-scene"),displayName:"CAS Scene",canvasWidth:1920,canvasHeight:1080,baseAssetKey:worldAsset("cas/base")});
    const results=await Promise.allSettled([
      service.createMediaLayer(context,scene.id,{expectedSceneVersion:scene.version,key:key("cas-a"),displayName:"CAS A",mediaType:"PNG",assetKey:worldAsset("cas/a")}),
      service.createMediaLayer(context,scene.id,{expectedSceneVersion:scene.version,key:key("cas-b"),displayName:"CAS B",mediaType:"PNG",assetKey:worldAsset("cas/b")}),
    ]);
    expect(results.filter(result=>result.status==="fulfilled")).toHaveLength(1);
    expect(results.filter(result=>result.status==="rejected")).toHaveLength(1);
    const mediaCount=await db.prepare(`SELECT COUNT(*) count FROM pinoria_world_scene_layers WHERE scene_id=? AND layer_kind='MEDIA'`).bind(scene.id).first<{count:number}>();
    expect(mediaCount).toMatchObject({count:1});
    const auditCount=await db.prepare(`SELECT COUNT(*) count FROM audit_events WHERE action='PINORIA_WORLD_LAYER_CREATED' AND payload_json LIKE ?`).bind(`%${scene.id}%`).first<{count:number}>();
    expect(auditCount).toMatchObject({count:1});
  });



  it("keeps definition authoring progressive while preserving runtime and stale-write physics",async()=>{
    const service=new PinoriaWorldService(db,()=>new Date(now)),studentId=await learner("Progressive World Learner");
    const lifecycle=await service.createWorld(context,actorId,{key:key("lifecycle"),displayName:"",worldType:"CORE"});
    expect(lifecycle.displayName).toBe("");
    const active=await service.updateWorld(context,lifecycle.id,{expectedVersion:lifecycle.version,status:"ACTIVE"});
    const draftAgain=await service.updateWorld(context,lifecycle.id,{expectedVersion:active.version,status:"DRAFT"});
    const archived=await service.updateWorld(context,lifecycle.id,{expectedVersion:draftAgain.version,status:"ARCHIVED",displayName:""});
    expect(archived).toMatchObject({status:"ARCHIVED",displayName:"",worldType:"CORE"});
    const authorScene=await service.createScene(context,lifecycle.id,{expectedWorldVersion:archived.version,key:key("progressive-scene"),canvasWidth:1920,canvasHeight:1080,baseAssetKey:worldAsset("progressive/base")});
    expect(authorScene).toMatchObject({displayName:"",canvasWidth:1920,canvasHeight:1080,status:"ACTIVE"});
    const scenePatched=await service.updateScene(context,authorScene.id,{expectedVersion:authorScene.version,descriptionText:"Progressively enriched"});
    expect(scenePatched).toMatchObject({displayName:"",descriptionText:"Progressively enriched",canvasWidth:1920,canvasHeight:1080,baseAssetKey:worldAsset("progressive/base"),status:"ACTIVE"});
    await expect(service.grantWorld(context,actorId,studentId,lifecycle.id)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});

    const world=await service.createWorld(context,actorId,{key:key("stale-delete-world"),displayName:"Stale Delete",worldType:"SPECIAL"});
    const worldV2=await service.updateWorld(context,world.id,{expectedVersion:world.version,displayName:"Stale Delete V2"});
    await expect(service.deleteWorld(context,world.id,world.version,false)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
    const scene=await service.createScene(context,world.id,{expectedWorldVersion:worldV2.version,key:key("stale-scene"),displayName:"Stale Scene",canvasWidth:1920,canvasHeight:1080,baseAssetKey:worldAsset("stale/base")});
    const sceneV2=await service.updateScene(context,scene.id,{expectedVersion:scene.version,displayName:"Stale Scene V2"});
    await expect(service.deleteScene(context,scene.id,scene.version)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
    const layer=await service.createMediaLayer(context,scene.id,{expectedSceneVersion:sceneV2.version,key:key("stale-layer"),displayName:"Stale Layer",mediaType:"PNG",assetKey:worldAsset("stale/layer")});
    const layerV2=await service.updateLayer(context,layer.id,{expectedVersion:layer.version,positionX:1,positionY:1,scale:1,zIndex:21});
    await expect(service.deleteLayer(context,layer.id,layer.version)).rejects.toMatchObject({code:"PLATFORM_CONFLICT"});
    expect(layerV2.version).toBe(layer.version+1);
  });
});
