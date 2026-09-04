import {env} from "cloudflare:test";
import {describe,expect,it} from "vitest";
import type {FounderActorContext} from "../src/app/request-context";
import {executeFounderRequest,type FounderRequest} from "../src/transport/founder/founder-transport";

type Item={itemType:string;wearableKind:string|null;slot:string|null};
const actor:FounderActorContext={actorType:"founder",subject:"ward-f0-taxonomy",email:"ward-taxonomy@pino.invalid"};
const call=(request:FounderRequest)=>executeFounderRequest(env,request,actor);
const data=<T>(r:Awaited<ReturnType<typeof executeFounderRequest>>):T=>(r.body as {data:T}).data;
const body=(key:string,itemType:string,wearableKind:string|null,slot:string|null)=>({key,displayName:key,descriptionText:"",itemType,wearableKind,slot,collectionKey:null,seasonKey:null,gender:"ALL",rarityStars:2,tags:[],metadata:{}});

describe("PNR-WARD/F0 taxonomy",()=>{
  it("supports aura channels and accessory without consuming the 5-slot loadout",async()=>{
    for(const kind of ["AURA_BACK","AURA_GROUND","PATH_MARK"]){
      const item=data<Item>(await call({method:"POST",path:"pinoria/ward/catalog/items",body:body(`f0-${kind.toLowerCase().replace("_","-")}`,"WEARABLE",kind,null)}));
      expect(item).toMatchObject({itemType:"WEARABLE",wearableKind:kind,slot:null});
    }
    const accessory=data<Item>(await call({method:"POST",path:"pinoria/ward/catalog/items",body:body("f0-accessory","ACCESSORY",null,null)}));
    expect(accessory).toMatchObject({itemType:"ACCESSORY",wearableKind:null,slot:null});
    const invalid=await call({method:"POST",path:"pinoria/ward/catalog/items",body:body("f0-bad-aura","WEARABLE","AURA_GROUND","BACK")});
    expect(invalid).toMatchObject({status:400});
  });
});