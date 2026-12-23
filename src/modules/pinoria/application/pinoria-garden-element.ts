// PAP-2949 Sky Garden. Pure preview over a pinned cycle-start snapshot.
// No rule discovery, RNG, inventory writes or publication.
const elements=["FIRE","WATER","WIND","LIGHTNING","NATURE","ICE","EARTH","METAL"] as const;
type Element=typeof elements[number];
type Effect="YIELD_UNITS"|"GROWTH_SECONDS"|"DISCOVERY"|"MUTATION";
type Channel="ABILITY"|"RESONANCE"|"REACTION";
type Source={expert:Element|null;plant:Element;weather:Element|null;encounter:Element|null};
type Match=Partial<Source>;
export type GardenElementRule=Readonly<{
  id:string;revision:number;enabled:boolean;start:number;end:number|null;
  channel:Channel;match:Match;priority:number;conflictGroup:string;
  effect:Effect;amount:number;cap:number;target?:string;
}>;
const sources=["expert","plant","weather","encounter"] as const;
function valid(ok:unknown):asserts ok{if(!ok)throw new RangeError("GARDEN_ELEMENT_INVALID");}
function natural(n:number){return Number.isSafeInteger(n)&&n>=0;}
function key(k:unknown){return typeof k==="string"&&k.trim().length>0;}
function checkRule(rule:GardenElementRule){
  valid(key(rule.id)&&natural(rule.revision)&&rule.revision>0&&typeof rule.enabled==="boolean");
  valid(natural(rule.start)&&(rule.end===null||(natural(rule.end)&&rule.end>rule.start)));
  valid(["ABILITY","RESONANCE","REACTION"].includes(rule.channel)&&natural(rule.priority)&&key(rule.conflictGroup));
  valid(["YIELD_UNITS","GROWTH_SECONDS","DISCOVERY","MUTATION"].includes(rule.effect));
  valid(natural(rule.amount)&&rule.amount>0&&natural(rule.cap)&&rule.cap>0);
  if(rule.effect==="MUTATION"||rule.effect==="DISCOVERY")valid(key(rule.target)&&rule.amount===1&&rule.cap===1);
  else valid(rule.target===undefined);
  const keys=Object.keys(rule.match) as (keyof Source)[];
  valid(keys.every(k=>sources.includes(k)&&elements.includes(rule.match[k] as Element)));
  if(rule.channel==="ABILITY")valid(keys.includes("expert"));
  else {
    valid(keys.length>=2);
    if(rule.channel==="REACTION")valid(new Set(keys.map(k=>rule.match[k])).size>=2);
  }
}
export function projectGardenElements(source:Readonly<Source>,cycleStart:number,rules:readonly GardenElementRule[]){
  valid(natural(cycleStart));
  for(const k of sources)valid((k!=="plant"&&source[k]===null)||elements.includes(source[k] as Element));
  const seen=new Set<string>();
  const matched=rules.filter(rule=>{
    checkRule(rule);
    valid(!seen.has(rule.id));seen.add(rule.id);
    return rule.enabled&&rule.start<=cycleStart&&(rule.end===null||cycleStart<rule.end)&&
      sources.every(k=>rule.match[k]===undefined||source[k]===rule.match[k]);
  }).sort((a,b)=>b.priority-a.priority||(a.id<b.id?-1:a.id>b.id?1:0));
  // A single secondary slot bounds interactions. Primary wins a conflict.
  const primary=matched.find(r=>r.channel==="ABILITY");
  const secondary=matched.find(r=>r.channel!=="ABILITY"&&r.conflictGroup!==primary?.conflictGroup);
  const effects=[];
  for(const r of [primary,secondary]){
    if(!r)continue;
    const same=primary&&primary!==r&&r.effect===primary.effect;
    const cap=same?Math.min(primary.cap,r.cap):r.cap;
    const used=same?Math.min(primary.amount,primary.cap):0;
    const amount=Math.min(r.amount,cap-used);
    if(amount>0)effects.push(Object.freeze({ruleId:r.id,revision:r.revision,channel:r.channel,
      effect:r.effect,amount,target:r.target??null}));
  }
  return Object.freeze({cycleStart,source:Object.freeze({...source}),effects:Object.freeze(effects)});
}
