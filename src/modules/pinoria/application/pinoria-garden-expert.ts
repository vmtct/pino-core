// PAP-2948 Sky Garden. Pure projection over canonical ownership and lifetime duplicate credits.
// Caller supplies published per-expert costs, authoritative timestamps and current Center scope.
type Expert = Readonly<{id:string; revision:number; duplicateCredits:number; levelCosts:readonly number[]}>;
type Assignment = Readonly<{lane:number; expertId:string}>;
export type GardenFormation = Readonly<{
  version:number;
  effectiveAt:number;
  lanes:readonly Readonly<{lane:number; expertId:string; expertRevision:number; level:number}>[];
}>;

function valid(value:unknown): asserts value {
  if(!value) throw new RangeError("GARDEN_EXPERT_INVALID");
}
function natural(n:number){return Number.isSafeInteger(n)&&n>=0;}
function laneNumber(n:number){return natural(n)&&n>=1&&n<=4;}

/** Credits are never debited here. Remainders at the configured cap stay banked. */
export function gardenConstellation(duplicateCredits:number, levelCosts:readonly number[]){
  const hasCostSchedule: boolean = Array.isArray(levelCosts);
  valid(natural(duplicateCredits) && hasCostSchedule);
  let remaining=duplicateCredits,level=0;
  for(const [index,cost] of levelCosts.entries()){
    valid(natural(cost)&&cost>0);
    if(index===level&&remaining>=cost){remaining-=cost;level++;}
  }
  return {level,remaining,nextCost:levelCosts[level]??null};
}

/** Full desired layout permits a single atomic move/swap and explicit removal by omission.
 * Rebuild from owned entries so a client cannot choose its own level or overwrite a past cycle.
 */
export function planGardenFormation(
  prior:GardenFormation|null,expectedVersion:number,effectiveAt:number,
  unlockedLanes:readonly number[],owned:readonly Expert[],desired:readonly Assignment[]
):GardenFormation{
  valid(natural(expectedVersion)&&expectedVersion<Number.MAX_SAFE_INTEGER&&expectedVersion===(prior?.version??0));
  valid(natural(effectiveAt)&&(!prior||effectiveAt>=prior.effectiveAt));
  const open=new Set(unlockedLanes);
  valid(open.size===unlockedLanes.length&&[...open].every(laneNumber)&&desired.length<=open.size);
  const roster=new Map<string,Expert>();
  for(const expert of owned){
    valid(typeof expert.id==="string"&&expert.id.trim()!==""&&!roster.has(expert.id));
    valid(natural(expert.revision)&&expert.revision>0);
    roster.set(expert.id,expert);
  }
  const used=new Set<string>();
  const lanes=desired.map(({lane,expertId})=>{
    const expert=roster.get(expertId);
    valid(expert&&open.delete(lane)&&!used.has(expertId));
    used.add(expertId);
    const {level}=gardenConstellation(expert.duplicateCredits,expert.levelCosts);
    return Object.freeze({lane,expertId,expertRevision:expert.revision,level});
  }).sort((a,b)=>a.lane-b.lane);
  return Object.freeze({version:expectedVersion+1,effectiveAt,lanes:Object.freeze(lanes)});
}

/** Choose the last active formation at cycle start. Persist that result with the cycle. */
export function gardenCycleExpert(history:readonly GardenFormation[],lane:number,cycleStart:number){
  valid(laneNumber(lane)&&natural(cycleStart));
  let active:GardenFormation|undefined;
  let previous:GardenFormation|undefined;
  for(const record of history){
    valid(!previous||(record.version>previous.version&&record.effectiveAt>=previous.effectiveAt));
    if(record.effectiveAt<=cycleStart) active=record;
    previous=record;
  }
  return active?.lanes.find(row=>row.lane===lane)??null;
}
