import {env} from "cloudflare:test";
import {beforeAll,describe,expect,it} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {ensurePermissionRegistry} from "../src/modules/access-control/application/permission-registry-sync";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";
import {executeBoAccessAsPrincipal,type BoAccessRequest} from "../src/transport/bo/bo-transport";

const db=env.DB,at="2026-10-03T15:00:00.000Z";
let access:AccessService,founder:AccessPrincipal,targetSelf:CanonicalId<"pinoria_self">,variantA:CanonicalId<"pinoria_wearable_variant">,variantB:CanonicalId<"pinoria_wearable_variant">;
const emptyCharacter=()=>({"HEAD/HAIR":null,FACE:null,HEADWEAR:null,OUTFIT:null,BACK:null,AURA_BACK:null,AURA_GROUND:null,PATH_MARK:null});
const emptyRelics=()=>({"1":null,"2":null,"3":null,"4":null,"5":null,"6":null,"7":null,"8":null});

beforeAll(async()=>{
  const bootstrap=await ensureFounderBootstrap(db,createRequestContext("development"),"personal-ward-founder@pino.invalid");await ensurePermissionRegistry(db,createRequestContext("development"));access=new AccessService(db);founder={userId:bootstrap.founderUserId,staffMemberId:null,externalProvider:"local_password",externalSubject:"founder",email:bootstrap.normalizedEmail};
  const staffId=createCanonicalId<"staff_member">(),personId=createCanonicalId<"person">(),characterId=createCanonicalId<"pinoria_character">();targetSelf=createCanonicalId<"pinoria_self">();
  await db.batch([db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Ward Target Staff','active',?,?)`).bind(staffId,at,at),db.prepare(`INSERT INTO persons(id,created_at,updated_at,version) VALUES(?,?,?,1)`).bind(personId,at,at),db.prepare(`INSERT INTO person_staff_member_links(staff_member_id,person_id,link_source,created_at) VALUES(?,?,'STAFF_PINORIA_PROVISIONING',?)`).bind(staffId,personId,at),db.prepare(`INSERT INTO pinoria_selfs(id,person_id,status,created_at,updated_at,version) VALUES(?,?,'ACTIVE',?,?,1)`).bind(targetSelf,personId,at,at),db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version,pinoria_self_id) VALUES(?,NULL,NULL,'{}',?,?,1,?)`).bind(characterId,at,at,targetSelf)]);
  variantA=await seedVariant("personal-ward-a");variantB=await seedVariant("personal-ward-b");
});

describe.sequential("PNR-WARD Personal Ward BO ACL",()=>{
  it("separates view from grant",async()=>{
    const view=await user("ward-view",["pinoria.ward.subject.view"]);const listed=await call(view,{method:"GET",path:"pinoria/ward/subjects"});expect(listed.status).toBe(200);expect((listed.body as {data:{capabilities:Record<string,boolean>}}).data.capabilities).toEqual({view:true,equip:false,unequip:false,grant:false,revoke:false});
    expect(await call(view,{method:"POST",path:`pinoria/ward/subjects/${targetSelf}/grants`,idempotencyKey:"view-cannot-grant",body:{kind:"VARIANT",itemId:variantA,sourceReference:"test"}})).toMatchObject({status:403,body:{error:{code:"ACCESS_PERMISSION_DENIED"}}});
    const grant=await user("ward-grant",["pinoria.ward.subject.grant"]);expect((await call(grant,{method:"POST",path:`pinoria/ward/subjects/${targetSelf}/grants`,idempotencyKey:"grant-a",body:{kind:"VARIANT",itemId:variantA,sourceReference:"test"}})).status).toBe(201);
    expect((await call(grant,{method:"GET",path:`pinoria/ward/subjects/${targetSelf}`})).status).toBe(403);
  });

  it("requires equip for empty->item and unequip for item->empty",async()=>{
    const unequipOnly=await user("ward-unequip-only",["pinoria.ward.subject.unequip"]);
    expect((await call(unequipOnly,{method:"PUT",path:`pinoria/ward/subjects/${targetSelf}/setup`,idempotencyKey:"no-equip",body:{expectedCharacterVersion:0,characterSlots:{...emptyCharacter(),HEADWEAR:variantA},expectedRelicVersion:0,relicSlots:emptyRelics()}})).status).toBe(403);
    const equipOnly=await user("ward-equip-only",["pinoria.ward.subject.equip"]);
    expect((await call(equipOnly,{method:"PUT",path:`pinoria/ward/subjects/${targetSelf}/setup`,idempotencyKey:"equip-a",body:{expectedCharacterVersion:0,characterSlots:{...emptyCharacter(),HEADWEAR:variantA},expectedRelicVersion:0,relicSlots:emptyRelics()}})).status).toBe(200);
    expect((await call(equipOnly,{method:"PUT",path:`pinoria/ward/subjects/${targetSelf}/setup`,idempotencyKey:"cannot-clear",body:{expectedCharacterVersion:1,characterSlots:emptyCharacter(),expectedRelicVersion:1,relicSlots:emptyRelics()}})).status).toBe(403);
    expect((await call(unequipOnly,{method:"PUT",path:`pinoria/ward/subjects/${targetSelf}/setup`,idempotencyKey:"clear-a",body:{expectedCharacterVersion:1,characterSlots:emptyCharacter(),expectedRelicVersion:1,relicSlots:emptyRelics()}})).status).toBe(200);
  });

  it("requires both unequip and equip for replacement",async()=>{
    const grant=await user("ward-grant-b",["pinoria.ward.subject.grant"]);await call(grant,{method:"POST",path:`pinoria/ward/subjects/${targetSelf}/grants`,idempotencyKey:"grant-b",body:{kind:"VARIANT",itemId:variantB,sourceReference:"test"}});
    const equip=await user("ward-equip-seed",["pinoria.ward.subject.equip"]);await call(equip,{method:"PUT",path:`pinoria/ward/subjects/${targetSelf}/setup`,idempotencyKey:"equip-a-again",body:{expectedCharacterVersion:2,characterSlots:{...emptyCharacter(),HEADWEAR:variantA},expectedRelicVersion:2,relicSlots:emptyRelics()}});
    expect((await call(equip,{method:"PUT",path:`pinoria/ward/subjects/${targetSelf}/setup`,idempotencyKey:"replace-denied",body:{expectedCharacterVersion:3,characterSlots:{...emptyCharacter(),HEADWEAR:variantB},expectedRelicVersion:3,relicSlots:emptyRelics()}})).status).toBe(403);
    const both=await user("ward-both",["pinoria.ward.subject.equip","pinoria.ward.subject.unequip"]);expect((await call(both,{method:"PUT",path:`pinoria/ward/subjects/${targetSelf}/setup`,idempotencyKey:"replace-ok",body:{expectedCharacterVersion:3,characterSlots:{...emptyCharacter(),HEADWEAR:variantB},expectedRelicVersion:3,relicSlots:emptyRelics()}})).status).toBe(200);
  });

  it("separates revoke from grant and blocks revoke while equipped",async()=>{
    const grantOnly=await user("ward-grant-only-2",["pinoria.ward.subject.grant"]);expect((await call(grantOnly,{method:"POST",path:`pinoria/ward/subjects/${targetSelf}/revocations`,idempotencyKey:"grant-cannot-revoke",body:{kind:"VARIANT",itemId:variantB,reason:"remove"}})).status).toBe(403);
    const revoke=await user("ward-revoke",["pinoria.ward.subject.revoke"]);expect((await call(revoke,{method:"POST",path:`pinoria/ward/subjects/${targetSelf}/revocations`,idempotencyKey:"equipped-revoke",body:{kind:"VARIANT",itemId:variantB,reason:"remove"}})).status).toBe(409);
    const unequip=await user("ward-unequip-final",["pinoria.ward.subject.unequip"]);await call(unequip,{method:"PUT",path:`pinoria/ward/subjects/${targetSelf}/setup`,idempotencyKey:"clear-final",body:{expectedCharacterVersion:4,characterSlots:emptyCharacter(),expectedRelicVersion:4,relicSlots:emptyRelics()}});
    expect((await call(revoke,{method:"POST",path:`pinoria/ward/subjects/${targetSelf}/revocations`,idempotencyKey:"revoke-ok",body:{kind:"VARIANT",itemId:variantB,reason:"remove"}})).status).toBe(200);
  });
});

async function seedVariant(key:string){const itemId=createCanonicalId<"pinoria_wearable_item">(),variantId=createCanonicalId<"pinoria_wearable_variant">();await db.batch([db.prepare(`INSERT INTO pinoria_wearable_items(id,wearable_key,display_name,item_type,wearable_kind,slot,rarity,set_id,metadata_json,status,created_at,updated_at,version,rarity_stars) VALUES(?,?,?,'WEARABLE','STANDARD','HEADWEAR','COMMON',NULL,'{}','ACTIVE',?,?,1,1)`).bind(itemId,key,key,at,at),db.prepare(`INSERT INTO pinoria_wearable_variants(id,wearable_id,variant_key,display_name,status,created_at,updated_at,metadata_json,render_mode,asset_key,poster_asset_key,render_metadata_json) VALUES(?,?,?,?,'ACTIVE',?,?,'{}','LAYER',?,NULL,'{}')`).bind(variantId,itemId,`${key}-v1`,key,at,at,`pinoria/ward/${key}.png`)]);return variantId;}
async function user(prefix:string,permissions:string[]){const staffId=createCanonicalId<"staff_member">(),userId=createCanonicalId<"access_user">(),email=`${prefix}-${userId.slice(-8)}@pino.invalid`;await db.batch([db.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,email,created_at,updated_at) VALUES(?,?,'active',?,?,?)`).bind(staffId,prefix,email,at,at),db.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).bind(userId,staffId,at,at)]);const roleId=await access.createRole(createRequestContext("development"),founder,{roleKey:`${prefix}-${userId.slice(-8)}`,displayName:prefix,permissionKeys:["team.bo.access",...permissions]});await access.assignRole(createRequestContext("development"),founder,{userId,roleId,scopeType:"GLOBAL",scopeId:null});return{principal:{userId,staffMemberId:staffId,externalProvider:"local_password",externalSubject:`local-password:${userId}`,email} satisfies AccessPrincipal};}
async function call(subject:Awaited<ReturnType<typeof user>>,request:BoAccessRequest){return executeBoAccessAsPrincipal(env,request,subject.principal);}
