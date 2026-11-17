// PAP-2031 — decoder only; authorization tested separately.
import {expect,it} from "vitest";
import {decodeTosPlsWishDraw} from "../src/transport/tos/pls-wish-command";
const id="019a0000-0000-7000-8000-000000000001";
const body={learnerId:id,centerId:id,policyRevisionId:id,bannerRevisionId:id,expectedCost:100,count:10};
it("hashes header only, preserves exact quote and supports 1 through 10",async()=>{
 const x=await decodeTosPlsWishDraw(body,"qa-unique-key");
 expect(x).toMatchObject(body);expect(x.requestKeyHash).toMatch(/^[0-9a-f]{64}$/);
 expect((await decodeTosPlsWishDraw({...body,count:1}," qa-unique-key ")).requestKeyHash).toBe(x.requestKeyHash);
 expect((await decodeTosPlsWishDraw(body,"different-key")).requestKeyHash).not.toBe(x.requestKeyHash);
});
it("rejects client balance, outcomes, actor, supplied hash, legacy currency and unsafe shapes",async()=>{
 for(const b of [{...body,balance:1000},{...body,actorId:id},{...body,requestKeyHash:"a".repeat(64)},{...body,items:[]},{...body,currency:"ENERGY_SEED"},{...body,count:0},{...body,count:11},{...body,count:"1"},{...body,expectedCost:0},{...body,expectedCost:1000001},{...body,bannerRevisionId:"legacy"},{...body,policyRevisionId:null}])await expect(decodeTosPlsWishDraw(b,"qa")).rejects.toMatchObject({httpStatus:400});
 for(const k of [null,"","   ","a".repeat(257)])await expect(decodeTosPlsWishDraw(body,k)).rejects.toMatchObject({httpStatus:400});
});
