// PAP-1768 — Parent Center multi-select, Epic PAP-1384 SCH-PARENTS-GUARDIANS.
// Internal, pure, defensive delta planner; NOT an authorization provider, DB writer or route.
// A future transactional writer must obtain a trusted snapshot and enforce effective
// per-Center write grants, CAS, idempotency and audited atomic persistence itself.
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";

type CenterId=CanonicalId<"center">;

export interface ParentCenterMembershipDeltaInput {
  selectedCenterId:CenterId;
  expectedVersion:number;
  currentVersion:number;
  /** Effective write-authorized Centers, not merely readable Centers. */
  writableCenterIds:readonly CenterId[];
  /** Source-owned complete trusted set, INCLUDING Centers this actor cannot edit. */
  currentDirectCenterIds:readonly CenterId[];
  /** Source-owned inherited Student/Guardian affiliations; never mutated here. */
  inheritedCenterIds:readonly CenterId[];
  /** Desired direct memberships ONLY within writableCenterIds. */
  requestedWritableDirectCenterIds:readonly CenterId[];
}

export interface ParentCenterMembershipDelta {
  addCenterIds:CenterId[];
  removeCenterIds:CenterId[];
  nextDirectCenterIds:CenterId[];
  changed:boolean;
}

const bad=(message:string)=>new DomainError({
  code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400,
});
const denied=()=>new DomainError({
  code:ErrorCode.AccessPermissionDenied,
  message:"Parent Center membership is outside the authorized write scope",
  category:"forbidden",httpStatus:403,
});
const conflict=(message:string)=>new DomainError({
  code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409,
});
const bounded=(value:readonly CenterId[],label:string):CenterId[]=>{
  if(!Array.isArray(value)||value.length>50)
    throw bad(label+" must be a bounded Center list");
  const rawIds:readonly unknown[]=value;
  const ids=rawIds.map(id=>{
    if(typeof id!=="string")throw bad(label+" contains an invalid Center");
    return parseCanonicalId<"center">(id);
  });
  if(new Set(ids).size!==ids.length)throw bad(label+" contains duplicate Centers");
  return ids;
};

/** No grants or writes are performed. Callers must not trust client-provided snapshots. */
export function planParentCenterMembershipDelta(
  input:ParentCenterMembershipDeltaInput
):ParentCenterMembershipDelta {
  if(!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||
     !Number.isSafeInteger(input.currentVersion)||input.currentVersion<1)
    throw bad("Parent version must be a positive integer");

  const selected=parseCanonicalId<"center">(input.selectedCenterId);
  const writable=bounded(input.writableCenterIds,"writableCenterIds");
  const current=bounded(input.currentDirectCenterIds,"currentDirectCenterIds");
  const inherited=bounded(input.inheritedCenterIds,"inheritedCenterIds");
  const requested=bounded(input.requestedWritableDirectCenterIds,"requestedWritableDirectCenterIds");

  if(writable.length===0)throw denied();
  const writableSet=new Set(writable);
  if(requested.some(id=>!writableSet.has(id)))throw denied();

  // Fail closed if selected Center cannot currently see this Parent.
  const currentlyVisible=new Set([...current,...inherited]);
  if(!currentlyVisible.has(selected))throw denied();

  if(input.expectedVersion!==input.currentVersion)
    throw conflict("Parent membership version is stale");

  const currentSet=new Set(current),requestedSet=new Set(requested);
  // Direct affiliations outside actor's WRITE scope are immutable and retained.
  const remove=current.filter(id=>writableSet.has(id)&&!requestedSet.has(id));
  const add=requested.filter(id=>!currentSet.has(id));
  const removeSet=new Set(remove);
  const next=[...current.filter(id=>!removeSet.has(id)),...add];

  // Inherited visibility does not disappear when direct membership is removed.
  // Explicitly guard the final effective affiliation until lifecycle policy exists.
  if(next.length===0&&inherited.length===0)
    throw conflict("Cannot remove the final accessible Parent affiliation");

  return {addCenterIds:add,removeCenterIds:remove,nextDirectCenterIds:next,
    changed:add.length>0||remove.length>0};
}
