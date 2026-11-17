import { describe, expect, it } from "vitest";
import { preparePlsWishReversal, type WishReversalReceipt, type WishReversalState } from "../src/modules/wish/domain/pls-wish-reversal";
const pity = { learnerId:"L",centerId:"C",familyId:"F",since4:0,since5:0,guarantee:false };
const receipt: WishReversalReceipt = { eventId:"draw",selfId:"self",unitCost:100,count:3,pityBefore:pity,
  pityAfter:{...pity,since4:3,since5:3},pityRevision:7,outcomes:[
    {ordinal:1,itemId:"old",duplicate:true,grant:null},
    {ordinal:2,itemId:"new",duplicate:false,grant:{itemId:"new",eventId:"grant",revision:2}},
    {ordinal:3,itemId:"new",duplicate:true,grant:null}
  ] };
const state: WishReversalState = {selfId:"self",selfVersion:9,pityHeadEventId:"draw",pityRevision:7,pity:receipt.pityAfter,
  alreadyReversed:false,owners:[{itemId:"new",status:"ACTIVE",revision:2,provenance:"WISH_DRAW",grantEventId:"grant",dependent:false}]};
describe("PAP-2029 strict reversal preparation",()=>{
  it("refunds the whole batch, restores prior pity and revokes only its exact new grant",()=>{
    expect(preparePlsWishReversal(receipt,state," reason ")).toEqual({eventId:"draw",selfId:"self",expectedSelfVersion:9,
      expectedPityRevision:7,expectedPityHeadEventId:"draw",restorePity:pity,refund:300,
      revoke:[{itemId:"new",eventId:"grant",revision:2}],reason:"reason"});
    expect(state.owners[0]?.status).toBe("ACTIVE");
  });
  it("fails closed on later pity, even if counters happen to coincide",()=>{
    expect(()=>preparePlsWishReversal(receipt,{...state,pityHeadEventId:"later"},"r")).toThrow("WISH_REVERSAL_PITY_DEPENDENCY");
    expect(()=>preparePlsWishReversal(receipt,{...state,pityRevision:8},"r")).toThrow("WISH_REVERSAL_PITY_DEPENDENCY");
    expect(()=>preparePlsWishReversal(receipt,{...state,pity:{...pity,centerId:"other"}},"r")).toThrow("WISH_REVERSAL_PITY_DEPENDENCY");
  });
  it("rejects changed/revoked/foreign grants and dependent equipment",()=>{
    const owner=state.owners[0]!;
    for(const changed of [{...owner,revision:3},{...owner,status:"REVOKED" as const},{...owner,provenance:"BO_MANUAL"},
      {...owner,grantEventId:"another"},{...owner,dependent:true}]){
      expect(()=>preparePlsWishReversal(receipt,{...state,owners:[changed]},"r")).toThrow("WISH_REVERSAL_OWNERSHIP_DEPENDENCY");
    }
  });
  it("rejects reversal replay, corrupted receipt, duplicate grant and empty reason",()=>{
    expect(()=>preparePlsWishReversal(receipt,{...state,alreadyReversed:true},"r")).toThrow("WISH_ALREADY_REVERSED");
    expect(()=>preparePlsWishReversal(receipt,state," ")).toThrow("WISH_REVERSAL_REASON_REQUIRED");
    expect(()=>preparePlsWishReversal({...receipt,count:2},state,"r")).toThrow("WISH_REVERSAL_RECEIPT_INVALID");
    const grant=receipt.outcomes[1]!;
    expect(()=>preparePlsWishReversal({...receipt,outcomes:[receipt.outcomes[0]!,grant,{...grant,ordinal:3}]},state,"r")).toThrow("WISH_REVERSAL_RECEIPT_INVALID");
  });
  it("permits a fully duplicate batch refund without revoking pre-existing ownership",()=>{
    const onlyDuplicates={...receipt,count:1,outcomes:[receipt.outcomes[0]!]};
    expect(preparePlsWishReversal(onlyDuplicates,{...state,owners:[]},"r")).toMatchObject({refund:100,revoke:[]});
  });
});
