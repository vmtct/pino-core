// PAP-2950 Sky Garden. Server supplies the published catalog, limits, identity and times.
type Scope="plant"|"crop";
type Target=Readonly<{plantId:string;family:string;scope:"plant"} | {plantId:string;family:string;scope:"crop";cycle:number}>;
type Rule=Readonly<{id:string;revision:number;enabled:boolean;families:readonly string[];scopes:readonly Scope[];
  group:string|null;priority:number;excludes:readonly string[]}>;
type Grant=Readonly<{id:string;revision:number}>;
type Policy=Readonly<{revision:number;plant:number;crop:number;combined:number}>;
type Change=Readonly<{target:Target;desired:readonly Grant[];effectiveAt:number;receipt:string;actorId:string}>;
function valid(ok:unknown):asserts ok {if(!ok)throw new RangeError("GARDEN_MUTATION_INVALID");}
function natural(n:number){return Number.isSafeInteger(n)&&n>=0;}
function text(s:string){return typeof s==="string"&&s.length>0&&s===s.trim();}
type Entry=Readonly<Grant & {group:string|null;priority:number;excludes:readonly string[]}>;
function checkStack(entries:readonly Entry[],cap:number){
 valid(natural(cap)&&entries.length<=cap);
 const ids=new Set(entries.map(e=>e.id)),groups=new Set<string>();
 valid(ids.size===entries.length);
 for(const e of entries){
  valid(!e.excludes.some(id=>ids.has(id)));
  if(e.group!==null){valid(text(e.group)&&!groups.has(e.group));groups.add(e.group);}
 }
}
const order=(a:Entry,b:Entry)=>b.priority-a.priority||(a.id<b.id?-1:a.id>b.id?1:0);

/** Explicit full replacement. An empty selection clears the target for future cycles. */
export function planGardenMutation(change:Change,catalog:readonly Rule[],policy:Policy,now:number,lastSettled:number){
 const {target,desired,effectiveAt,receipt,actorId}=change;
 valid(text(target.plantId)&&text(target.family)&&text(actorId)&&text(receipt));
 valid(natural(now)&&natural(effectiveAt)&&effectiveAt>=now&&natural(lastSettled));
 valid(target.scope==="plant"||(target.scope==="crop"&&natural(target.cycle)&&target.cycle>lastSettled));
 valid(natural(policy.revision)&&policy.revision>0&&natural(policy.plant)&&natural(policy.crop)&&natural(policy.combined));
 const rules=new Map(catalog.map(rule=>[rule.id,rule]));
 valid(rules.size===catalog.length);
 const entries=desired.map(({id,revision})=>{
  const rule=rules.get(id);
  valid(text(id)&&rule?.enabled===true&&natural(revision)&&revision>0&&rule.revision===revision);
  valid(rule.families.includes(target.family)&&rule.scopes.includes(target.scope)&&Number.isSafeInteger(rule.priority));
  return Object.freeze({id,revision,priority:rule.priority,group:rule.group,excludes:Object.freeze([...rule.excludes])});
 }).sort(order);
 checkStack(entries,Math.min(policy[target.scope],policy.combined));
 return Object.freeze({source:"MANUAL" as const,actorId,receipt,target:Object.freeze({...target}),effectiveAt,
  policyRevision:policy.revision,combinedCap:policy.combined,entries:Object.freeze(entries)});
}
type Snapshot=ReturnType<typeof planGardenMutation>;
/** Resolve from append-ordered receipts. Retain past snapshots when a catalog changes. */
export function gardenCycleMutations(history:readonly Snapshot[],plantId:string,cycle:number,cycleStart:number){
 valid(text(plantId)&&natural(cycle)&&cycle>0&&natural(cycleStart));
 let plant:Snapshot|undefined,crop:Snapshot|undefined;
 for(const s of history){
  if(s.target.plantId!==plantId||s.effectiveAt>cycleStart)continue;
  if(s.target.scope==="plant"){
   if(!plant||plant.effectiveAt<=s.effectiveAt)plant=s;
  }else if(s.target.cycle===cycle&&(!crop||crop.effectiveAt<=s.effectiveAt))crop=s;
 }
 const active=[plant,crop].filter((s):s is Snapshot=>!!s&&s.entries.length>0);
 const entries=active.flatMap(s=>s.entries).sort(order);
 if(active.length)checkStack(entries,Math.min(...active.map(s=>s.combinedCap)));
 return Object.freeze({entries:Object.freeze(entries),receipts:Object.freeze(active.map(s=>s.receipt))});
}
