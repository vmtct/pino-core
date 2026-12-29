// PAP-2944 Sky Garden B2.2. Internal only. Trusted adapters resolve authority and visit time.
import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { createCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { prepareAvatarWorldScopeGuard, resolveAvatarWorldLearner, type AvatarWorldSubject } from "./world-avatar-learner-eligibility";
import { projectGardenCycles } from "./pinoria-garden-cycle";

type Definition={crop:string;units:number;growthMs:number;firstDelayMs:number;intervalMs:number;maxCycles:number;nextPhaseKey:string;lifecycle:"single"|"recurring"};
type Plant=Definition & {id:string;seed:string;revision:number;ready:number;paid:number;phase:string;locked:boolean};
import {planGardenFormation,type GardenFormation} from "./pinoria-garden-expert";
type State={pots?:Record<string,{itemId:string;revision:number}>;formation?:GardenFormation;plants:Record<string,Plant>;seedRevision?:number};
type Command={world:CanonicalId<"pinoria_world_instance">;worldVersion:number;version:number;key:string;reason:string} & (
 | {kind:"plant"|"replace";slot:string;seed:string;revision:number;confirmLoss?:boolean}
 | {kind:"pot";slot:string;potId:string|null;revision:number|null}
 | {kind:"swap";slot:string;to:string}
 | {kind:"harvest";slot:string}
 | {kind:"lock";slot:string;locked:boolean}
 | {kind:"formation";expectedFormation:number;desired:{lane:number;expertId:string}[]} | {kind:"arrival";visit:string});
type Access={actorId:string;centerId:string;selfId:string;surface:"BO"|"TOS"|"PRESENCE";role:"Manager"|"Founder"|"PA";activity:boolean;windowId?:string|undefined;visit?:string;arrivalMs?:number};
function check(ok:unknown):asserts ok {if(!ok)throw new Error("GARDEN_INVALID_OR_DENIED");}
const slot=(s:string)=>/^[1-4][.][1-5]$/.test(s);
export async function executeGardenLifecycle(db:D1Database,ctx:RequestContext,s:AvatarWorldSubject,c:Command,
 authorize:(subject:AvatarWorldSubject,command:Command)=>Promise<Access>,clock=Date.now){
 const actor=ctx.actor;
 check(actor?.actorType==="user"&&!actor.support&&c.reason.trim()&&c.key.trim()&&Number.isSafeInteger(c.version)&&c.version>0);
 const a=await authorize(s,c);
 check(a.actorId===actor.actorId&&a.centerId===s.centerId&&a.selfId===s.selfId);
 const bo=a.surface==="BO"&&["Founder","Manager"].includes(a.role);
 const now=clock();
 let at=now;
 if(c.kind==="arrival"){
   check(a.surface==="PRESENCE"&&c.visit&&a.visit===c.visit&&a.arrivalMs!==undefined&&a.arrivalMs<=now);
   at=a.arrivalMs;
 }else{
   const stationPa=a.surface==="TOS"&&a.role==="PA";
   check((c.kind==="formation"||slot(c.slot))&&(bo||stationPa));
   if(c.kind==="lock")check(bo&&typeof c.locked==="boolean");
   else if(!stationPa||a.windowId)check(a.activity&&a.windowId);
 }
 const current=await resolveAvatarWorldLearner(db,s.selfId,s.centerId);
 check(current.studentProfileId===s.studentProfileId&&current.personId===s.personId&&current.selfVersion===s.selfVersion&&current.affiliationVersion===s.affiliationVersion);
 const key=c.kind==="arrival"?"visit:"+c.visit:"manual:"+c.key;
 const fingerprint=JSON.stringify([s.centerId,c.world,c.kind==="arrival"?[c.visit,at]:[actor.actorId,c]]);
 async function replay(){
   const r=await db.prepare("SELECT id,fingerprint,expected,window_id,outcomes FROM pinoria_garden_actions WHERE self_id=? AND operation_key=?").bind(s.selfId,key).first<{id:string;fingerprint:string;expected:number;window_id:string|null;outcomes:string}>();
   if(!r)return null;
   // The insert trigger checks new actions. Replays must still belong to the
   // same live activity, even after BO replaces or closes a window.
   if(a.surface==="TOS"&&a.windowId){
     const active=await db.prepare(`
       SELECT 1 AS active FROM pinoria_garden_windows w
       WHERE w.id=? AND w.center_id=? AND w.enabled=1
         AND w.start_ms<=? AND (w.end_ms IS NULL OR ?<w.end_ms)
         AND NOT EXISTS (
           SELECT 1 FROM pinoria_garden_windows newer
           WHERE newer.center_id=w.center_id AND newer.root_id=w.root_id
             AND newer.version>w.version
         )`).bind(a.windowId,s.centerId,now,now).first();
     if(!active||r.window_id!==a.windowId)throw new Error("GARDEN_ACTIVITY_DENIED");
   }
   check(r.fingerprint===fingerprint);
   return {id:r.id,version:r.expected+1,outcomes:JSON.parse(r.outcomes) as typeof outcomes};
 }
 const prior=await replay();if(prior)return prior;
 const last=await db.prepare("SELECT state,expected FROM pinoria_garden_actions WHERE world_id=? AND self_id=? ORDER BY expected DESC LIMIT 1").bind(c.world,s.selfId).first<{state:string;expected:number}>();
 check(!last||last.expected<c.version);
 const state:State=last?JSON.parse(last.state) as State:{plants:{}};
 const plants=state.plants;
 const deltas:Record<string,number>={};
 const outcomes:{plant:string;from:number;through:number;crop:string;quantity:number}[]=[];
 function credit(p:Plant,n:number){
   if(n<=p.paid)return;
   const quantity=(n-p.paid)*p.units;
   check(Number.isSafeInteger(quantity)&&quantity>0);
   deltas[p.crop]=(deltas[p.crop]??0)+quantity;
   outcomes.push({plant:p.id,from:p.paid+1,through:n,crop:p.crop,quantity});p.paid=n;
 }
 function settle(p:Plant){
   if(p.lifecycle!=="recurring"||at<p.ready+p.firstDelayMs)return;
   const result=projectGardenCycles({...p,firstDueAt:p.ready+p.firstDelayMs},0,at);
   credit(p,result.completed);
   if(result.transition)p.phase=result.transition.phaseKey;
 }
 if(c.kind==="arrival")Object.values(plants).forEach(settle);
 else if(c.kind==="formation"){
   check(Array.isArray(c.desired)&&c.desired.length<=4);
   const capacity=await db.prepare("SELECT lane FROM pinoria_garden_capacity WHERE world_instance_id=? AND slot=0").bind(c.world).all<{lane:number}>();
   const roster=await db.prepare(`SELECT i.item_id AS id,h.revision,e.duplicate_credits AS duplicateCredits,r.config_json
    FROM pinoria_garden_inventory i JOIN pinoria_garden_items d ON d.id=i.item_id AND d.kind='EXPERT'
    JOIN pinoria_garden_expert_credits e ON e.self_id=i.self_id AND e.item_id=i.item_id
    JOIN pinoria_garden_item_heads h ON h.item_id=i.item_id AND h.enabled=1
    JOIN pinoria_garden_item_revisions r ON r.item_id=h.item_id AND r.revision=h.revision
    WHERE i.self_id=? AND i.quantity=1`).bind(s.selfId).all<{id:string;revision:number;duplicateCredits:number;config_json:string}>();
   const owned=roster.results.map(row=>({...row,levelCosts:(JSON.parse(row.config_json) as {levelCosts?:number[]}).levelCosts??[]}));
   state.formation=planGardenFormation(state.formation??null,c.expectedFormation,now,capacity.results.map(row=>row.lane),owned,c.desired);
 }
 else {
   const p=plants[c.slot];
   if(c.kind==="pot"){
     check(!p?.locked);
     const [lane,position]=c.slot.split(".");
     check(await db.prepare("SELECT 1 FROM pinoria_garden_capacity WHERE world_instance_id=? AND lane=? AND slot=? AND slot>0").bind(c.world,Number(lane),Number(position)).first());
     const pots:NonNullable<State["pots"]>=state.pots ??= {}, previous=pots[c.slot];
     if(previous)deltas[previous.itemId]=1;
     if(c.potId===null){
       check(previous&&c.revision===null);
       delete pots[c.slot];
     }else{
       check(previous?.itemId!==c.potId&&c.revision!==null&&Number.isSafeInteger(c.revision)&&c.revision>0);
       check(await db.prepare(`SELECT 1 FROM pinoria_garden_inventory i
         JOIN pinoria_garden_items d ON d.id=i.item_id AND d.kind='POT'
         JOIN pinoria_garden_item_heads h ON h.item_id=i.item_id AND h.enabled=1 AND h.revision=?
         WHERE i.self_id=? AND i.item_id=? AND i.quantity>0`).bind(c.revision,s.selfId,c.potId).first());
       // Migration 0233 checks the debited item's revision through this shared field.
       state.seedRevision=c.revision;
       deltas[c.potId]=-1;
       pots[c.slot]={itemId:c.potId,revision:c.revision};
     }
   }else if(c.kind==="lock"){check(p);p.locked=c.locked;}
   else if(c.kind==="swap"){
     check(p&&!p.locked&&slot(c.to)&&c.to!==c.slot&&!plants[c.to]?.locked);
     const other=plants[c.to];if(other)plants[c.slot]=other;else delete plants[c.slot];plants[c.to]=p;
   }else if(c.kind==="harvest"){
     check(p&&!p.locked&&p.lifecycle==="single"&&at>=p.ready);credit(p,1);delete plants[c.slot];
   }else{
     check(c.kind==="plant"?!p:c.kind==="replace"&&p&&!p.locked&&c.confirmLoss===true);
     if(p)settle(p);
     const row=await db.prepare("SELECT r.config_json FROM pinoria_garden_item_revisions r JOIN pinoria_garden_items i ON i.id=r.item_id JOIN pinoria_garden_items o ON o.id=json_extract(r.config_json,'$.crop') WHERE i.kind='SEED' AND o.kind IN ('CROP','MATERIAL') AND r.item_id=? AND r.revision=?").bind(c.seed,c.revision).first<{config_json:string}>();
     check(row);const d:Definition=JSON.parse(row.config_json) as Definition;
     check(Number.isSafeInteger(d.units)&&d.units>0&&Number.isSafeInteger(d.growthMs)&&d.growthMs>=0&&Number.isSafeInteger(at+d.growthMs));
     if(d.lifecycle==="recurring"){
       check(Number.isSafeInteger(d.firstDelayMs)&&d.firstDelayMs>=0);
       projectGardenCycles({...d,firstDueAt:at+d.growthMs+d.firstDelayMs},0,at);
     }else check(d.lifecycle==="single");
     state.seedRevision=c.revision;deltas[c.seed]=-1;
     plants[c.slot]={...d,id:createCanonicalId<"plant">(),ready:at+d.growthMs,seed:c.seed,revision:c.revision,paid:0,phase:"INITIAL",locked:false};
   }
 }
 const id=createCanonicalId<"garden_action">();
 const [guard,clear]=prepareAvatarWorldScopeGuard(db,s,{kind:"configure",instanceId:c.world,expectedVersion:c.worldVersion},createCanonicalId<"pinoria_world_write_token">());
 const write=db.prepare("INSERT INTO pinoria_garden_actions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)").bind(id,c.world,s.selfId,s.centerId,actor.actorId,key,fingerprint,c.version,now,JSON.stringify(state),JSON.stringify(deltas),JSON.stringify(outcomes),c.kind==="arrival"||c.kind==="lock"?null:a.windowId??null,c.kind);
 const audit=new AuditRepository(db).prepareAppend(createAuditEvent(ctx,"GARDEN_"+c.kind,"garden_action",id,{surface:a.surface,reason:c.reason,centerId:s.centerId,world:c.world,at,deltas}));
 try{await db.batch([guard,write,audit,clear]);}catch(err){const raced=await replay();if(raced)return raced;throw err;}
 return {id,version:c.version+1,outcomes};
}
