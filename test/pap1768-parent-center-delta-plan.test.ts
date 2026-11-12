// PAP-1768 — Parent Center multi-select; Epic PAP-1384 SCH-PARENTS-GUARDIANS.
// Domain-only proposed delta. No runtime writer, public route or permission grant.
import {describe,expect,it} from "vitest";
import {planParentCenterMembershipDelta} from "../src/modules/identity/application/parent-center-membership-delta-plan";
import {createCanonicalId,type CanonicalId} from "../src/platform/ids/canonical-id";

type CenterId=CanonicalId<"center">;
const a=createCanonicalId<"center">(),b=createCanonicalId<"center">();
const input=(overrides:Record<string,unknown>={})=>({
  selectedCenterId:a,
  expectedVersion:3,
  currentVersion:3,
  writableCenterIds:[a,b],
  currentDirectCenterIds:[a],
  inheritedCenterIds:[],
  requestedWritableDirectCenterIds:[a,b],
  ...overrides,
});

describe("PAP-1768 Center membership direct-affiliation delta planner (NOT a writer)",()=>{
  it("plans only genuinely added direct affiliations in stable order",()=>{
    const result=planParentCenterMembershipDelta(input());
    expect(result).toEqual({addCenterIds:[b],removeCenterIds:[],nextDirectCenterIds:[a,b],changed:true});
  });

  it("preserves unrelated existing direct membership outside this manager's writable Centers",()=>{
    const result=planParentCenterMembershipDelta(input({
      writableCenterIds:[a],
      currentDirectCenterIds:[a,b],
      requestedWritableDirectCenterIds:[a],
    }));
    expect(result).toEqual({addCenterIds:[],removeCenterIds:[],nextDirectCenterIds:[a,b],changed:false});
  });

  it("refuses requesting a Center without a write grant (not just selected-Center access)",()=>{
    expect(()=>planParentCenterMembershipDelta(input({
      writableCenterIds:[a],
      requestedWritableDirectCenterIds:[a,b],
    }))).toThrowError(expect.objectContaining({httpStatus:403}));
  });

  it("refuses mutations when the selected Center cannot see the existing Parent",()=>{
    expect(()=>planParentCenterMembershipDelta(input({
      currentDirectCenterIds:[b],
      inheritedCenterIds:[],
    }))).toThrowError(expect.objectContaining({httpStatus:403}));
  });

  it("rejects final affiliation removal when it would orphan the Parent",()=>{
    expect(()=>planParentCenterMembershipDelta(input({
      writableCenterIds:[a],
      requestedWritableDirectCenterIds:[],
    }))).toThrowError(expect.objectContaining({httpStatus:409}));
  });

  it("can revoke a direct affiliation while keeping inherited Student visibility untouched",()=>{
    expect(planParentCenterMembershipDelta(input({
      writableCenterIds:[a],
      inheritedCenterIds:[a],
      requestedWritableDirectCenterIds:[],
    }))).toEqual({addCenterIds:[],removeCenterIds:[a],nextDirectCenterIds:[],changed:true});
  });

  it("prevents stale version and invalid versions from entering the future CAS writer",()=>{
    expect(()=>planParentCenterMembershipDelta(input({expectedVersion:2})))
      .toThrowError(expect.objectContaining({httpStatus:409}));
    expect(()=>planParentCenterMembershipDelta(input({expectedVersion:0})))
      .toThrowError(expect.objectContaining({httpStatus:400}));
  });

  it("rejects duplicate Centers and malformed canonical IDs rather than silently rewriting intent",()=>{
    expect(()=>planParentCenterMembershipDelta(input({requestedWritableDirectCenterIds:[a,a]})))
      .toThrowError(expect.objectContaining({httpStatus:400}));
    expect(()=>planParentCenterMembershipDelta(input({requestedWritableDirectCenterIds:["not-uuid"]})))
      .toThrowError();
  });

  it("rejects oversized/invalid snapshots before any future transaction",()=>{
    expect(()=>planParentCenterMembershipDelta(input({writableCenterIds:[]})))
      .toThrowError(expect.objectContaining({httpStatus:403}));
    expect(()=>planParentCenterMembershipDelta(input({currentDirectCenterIds:"bad"})))
      .toThrowError(expect.objectContaining({httpStatus:400}));
    const many:CenterId[]=Array.from({length:51},()=>createCanonicalId<"center">());
    expect(()=>planParentCenterMembershipDelta(input({writableCenterIds:many})))
      .toThrowError(expect.objectContaining({httpStatus:400}));
  });

  it("does not remove inherited-only Center selections and treats unchanged direct set as no-op",()=>{
    const result=planParentCenterMembershipDelta(input({
      writableCenterIds:[a],
      inheritedCenterIds:[b],
      requestedWritableDirectCenterIds:[a],
    }));
    expect(result.changed).toBe(false);
    expect(result.nextDirectCenterIds).toEqual([a]);
  });
});
