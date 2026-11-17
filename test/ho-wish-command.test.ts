// PAP-2030: pure request decoder, not authentication/E2E.
import { expect,it } from "vitest";
import { decodeHoWishCommand } from "../src/transport/founder/ho-wish-command";
const id="019a0000-0000-7000-8000-000000000001";
const policy={centerId:id,expectedDraftVersion:0,expectedPointerVersion:0,name:"Policy",cost:100,definition:{rates:[.8036,.1764,.02],hard4:5,hard5:16,soft5:12,curve:[{position:16,rate:1}],featuredGuarantee:true}};
const banner={bannerId:id,centerId:null,expectedDraftVersion:0,expectedPointerVersion:0,familyId:"default",name:"Banner",startsAt:"2026-11-01T00:00:00.000Z",endsAt:"2026-12-01T00:00:00.000Z",pool:[{itemId:id,revision:1,weight:1,featured:false}]};
it("decodes exact signed-in caller-independent policy and global banner shapes",()=>{
 expect(decodeHoWishCommand("savePolicy",policy)).toEqual({action:"savePolicy",input:policy});
 expect(decodeHoWishCommand("saveBanner",banner)).toEqual({action:"saveBanner",input:banner});
 expect(decodeHoWishCommand("publishPolicy",{centerId:id,draftVersion:1,expectedPointerVersion:0})).toMatchObject({action:"publishPolicy"});
 expect(decodeHoWishCommand("retireBanner",{bannerId:id,revisionId:id,expectedPointerVersion:1,reason:"retire"})).toMatchObject({action:"retireBanner"});
});
it("rejects untrusted identity, rarity overrides, legacy currency, missing fields and coercion",()=>{
 for(const body of [{...policy,actorId:id},{...policy,cost:"100"},{...policy,centerId:null},{...policy,definition:{...policy.definition,guarantee:"yes"}},{...policy,definition:{...policy.definition,rates:[.8,.2]}},{...policy,definition:{...policy.definition,curve:[{position:16,rate:1,extra:true}]}}])expect(()=>decodeHoWishCommand("savePolicy",body)).toThrow();
 for(const body of [{...banner,pool:[{...banner.pool[0],rarity:5}]},{...banner,policyId:id},{...banner,currency:"ENERGY_SEED"},{...banner,pool:[{...banner.pool[0],revision:"1"}]}])expect(()=>decodeHoWishCommand("saveBanner",body)).toThrow();
 expect(()=>decodeHoWishCommand("draw",{})).toThrow();
 expect(()=>decodeHoWishCommand("policies",{actorId:id})).toThrow();
 expect(()=>decodeHoWishCommand("publishBanner",{bannerId:id,draftVersion:0,expectedPointerVersion:0})).toThrow();
});

it("accepts only exact versioned public reveal references or explicit null",()=>{
 const media={"3":"https://assets.pinohouse.art/qa/wish-3.webm","4":null,"5":"https://assets.pinohouse.art/qa/wish-5.mp4"};
 const body={...policy,definition:{...policy.definition,media}};
 expect(decodeHoWishCommand("savePolicy",body)).toEqual({action:"savePolicy",input:body});
 for(const bad of [{...media,"3":"https://other.example/wish.webm"},{...media,"3":"http://assets.pinohouse.art/qa/wish.webm"},{...media,"3":"https://assets.pinohouse.art/qa/wish.webm?x=1"},{...media,"3":"https://assets.pinohouse.art/qa/wish.svg"},{...media,"3":"https://assets.pinohouse.art/qa/../wish.webm"},{...media,"6":null},{"3":null,"4":null}])expect(()=>decodeHoWishCommand("savePolicy",{...policy,definition:{...policy.definition,media:bad}})).toThrow();
});