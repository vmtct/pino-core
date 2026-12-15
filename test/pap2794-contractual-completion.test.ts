import {describe,expect,it} from "vitest";
import {resolveContractualCompletion,type ContractualCompletionSubject} from "../src/modules/membership/application/subscription-contractual-completion";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";

const subscriptionId=parseCanonicalId<"subscription">("0198d050-56c1-7ac5-b9ab-b0e45d912345");
const instant="2026-12-14T12:00:00.000Z";
const active:ContractualCompletionSubject={id:subscriptionId,lifecycle:"ACTIVE",contractualEndsOn:"2027-03-07",completedAt:null};

describe("PAP-2794 contractual completion read",()=>{
  it("uses only canonical end date and returns no fabricated units or occurrence",()=>{
    const input=Object.freeze({...active});
    const expected={status:"CONTRACTUAL",subscriptionId,contractualEndsOn:"2027-03-07",calculatedAt:instant,provenance:"SUBSCRIPTION_CONTRACTUAL_END"};
    expect(resolveContractualCompletion(input,instant)).toEqual(expected);
    expect(resolveContractualCompletion(input,instant)).toEqual(expected);
    expect(input).toEqual(active);
  });
  it("is not an automatic completion or entitlement command after the contract end",()=>{
    expect(resolveContractualCompletion(active,"2027-04-01T00:00:00.000Z")).toMatchObject({status:"CONTRACTUAL",contractualEndsOn:"2027-03-07"});
    expect(active.lifecycle).toBe("ACTIVE");
  });
  it("reflects the authoritative same-record date edit without a unit calculation",()=>{
    expect(resolveContractualCompletion({...active,contractualEndsOn:"2027-04-18"},instant)).toMatchObject({subscriptionId,contractualEndsOn:"2027-04-18"});
  });
  it("does not invent an end date for legacy contracts without one",()=>{
    expect(resolveContractualCompletion({...active,contractualEndsOn:null},instant)).toEqual({status:"UNAVAILABLE",subscriptionId,reason:"CONTRACTUAL_END_UNKNOWN",calculatedAt:instant});
  });
  it.each(["DRAFT","CANCELLED","SUPERSEDED"] as const)("keeps %s unavailable",lifecycle=>{
    expect(resolveContractualCompletion({...active,lifecycle},instant)).toEqual({status:"UNAVAILABLE",subscriptionId,reason:"SUBSCRIPTION_NOT_ACTIVE",calculatedAt:instant});
  });
  it("preserves the actual historical completion, not contract end",()=>{
    expect(resolveContractualCompletion({...active,lifecycle:"COMPLETED",completedAt:"2026-11-30T08:00:00.000Z"},instant)).toEqual({status:"ACTUAL",subscriptionId,completedAt:"2026-11-30T08:00:00.000Z"});
  });
  it("fails closed for missing actual completion and invalid request instant",()=>{
    expect(()=>resolveContractualCompletion({...active,lifecycle:"COMPLETED"},instant)).toThrow("Completed Subscription has no completed_at truth");
    expect(()=>resolveContractualCompletion(active,"not-an-instant")).toThrow();
  });
});
