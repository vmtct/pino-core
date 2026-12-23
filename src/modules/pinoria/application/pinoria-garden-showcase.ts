// PAP-2952 Sky Garden private Legacy visual projection.
type Media=Readonly<{key:string;revision:number}>;
type Plot=Readonly<{lane:number;slot:number;plant:Media|null;pot:Media|null}>;
type Expert=Readonly<{lane:number;expert:Media}>;
type Scene=Readonly<{theme:Media;plots:readonly Plot[];experts:readonly Expert[]}>;
function requireValid(v:unknown):asserts v{if(!v)throw new RangeError("GARDEN_SHOWCASE_INVALID");}
function media(m:Media){
 requireValid(typeof m.key==="string"&&/^[A-Za-z0-9_.-]{1,120}$/.test(m.key)&&Number.isSafeInteger(m.revision)&&m.revision>0);
 return Object.freeze({key:m.key,revision:m.revision});
}
function lane(n:number){requireValid(Number.isInteger(n)&&n>=1&&n<=4);return n;}
// Re-project at read time as well, including after round trips through storage.
export function projectScene(input:Scene):Scene{
 requireValid(Array.isArray(input.plots)&&input.plots.length<=20&&Array.isArray(input.experts)&&input.experts.length<=4);
 const used=new Set<string>();
 const plots=input.plots.map((p:Plot)=>{
   const key=lane(p.lane)+"."+p.slot;
   requireValid(Number.isInteger(p.slot)&&p.slot>=1&&p.slot<=5&&!used.has(key));
   used.add(key);
   return Object.freeze({lane:p.lane,slot:p.slot,plant:p.plant===null?null:media(p.plant),pot:p.pot===null?null:media(p.pot)});
 });
 const experts=input.experts.map((e:Expert)=>{
   const key="expert."+lane(e.lane);
   requireValid(!used.has(key));used.add(key);
   return Object.freeze({lane:e.lane,expert:media(e.expert)});
 });
 return Object.freeze({theme:media(input.theme),plots:Object.freeze(plots),experts:Object.freeze(experts)});
}
