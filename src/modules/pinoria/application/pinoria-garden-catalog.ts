// PAP-2945 Sky Garden. Private HO application service. Admission supplied only by host.
import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { createCanonicalId } from "../../../platform/ids/canonical-id";
import { projectGardenCycles } from "./pinoria-garden-cycle";

type Action="list"|"detail"|"create"|"update"|"publish"|"retire";
type Admission=(action:Action)=>Promise<{surface:"HO";role:"Founder";actorId:string}>;
type Draft={name:string;config:Record<string,unknown>};
type Change={requestKey:string;reason:string} & (
 | ({action:"create";kind:string;key:string}&Draft)
 | ({action:"update";itemId:string;expected:number}&Draft)
 | {action:"publish"|"retire";itemId:string;expected:number});
type Entry={id:string;item_id:string;version:number;status:string;name:string;config:string;kind:string};
function requireValid(value:unknown):asserts value{if(!value)throw new Error("GARDEN_CATALOG_INVALID");}
const itemSelect="SELECT l.id,l.item_id,l.version,l.status,l.name,l.config,i.kind,i.item_key FROM pinoria_garden_catalog_log l JOIN pinoria_garden_items i ON i.id=l.item_id ";
export function gardenCatalog(db:D1Database,ctx:RequestContext,admit:Admission,domain:"items"|"roots"="items"){
 const roots=domain==="roots";
 const select=roots?"SELECT l.id,l.root_id AS item_id,l.version,l.status,l.name,l.config,i.kind,i.root_key AS item_key FROM pinoria_garden_root_versions l JOIN pinoria_garden_roots i ON i.root_id=l.root_id ":itemSelect;
 async function authorize(action:Action){
  const actor=ctx.actor;
  if(actor?.actorType!=="user"||actor.support)throw new Error("GARDEN_HO_DENIED");
  const a=await admit(action);
  if(a.surface!=="HO"||a.role!=="Founder"||a.actorId!==actor.actorId)throw new Error("GARDEN_HO_DENIED");
  return actor.actorId;
 }
 const latest=(id:string)=>db.prepare(select+(roots?"WHERE l.root_id=? ORDER BY l.version DESC LIMIT 1":"WHERE l.item_id=? ORDER BY l.version DESC LIMIT 1")).bind(id).first<Entry>();
 return {
  async list(after=""){
   await authorize("list");
   return (await db.prepare(select+(roots?"WHERE i.root_id>? AND l.version=(SELECT MAX(version) FROM pinoria_garden_root_versions WHERE root_id=i.root_id) ORDER BY i.root_id LIMIT 100":"WHERE i.item_key>? AND l.version=(SELECT MAX(version) FROM pinoria_garden_catalog_log WHERE item_id=i.id) ORDER BY i.item_key LIMIT 100")).bind(after).all<Entry>()).results;
  },
  async detail(id:string){await authorize("detail");return latest(id);},
  async write(c:Change){
   requireValid(["create","update","publish","retire"].includes(c.action));
   const actor=await authorize(c.action);
   requireValid(c.requestKey.trim()&&c.reason.trim()&&c.reason.length<=1000);
   const fingerprint=JSON.stringify(c);
   const replay=async()=>{
    const r=await db.prepare(roots?"SELECT id,root_id AS item_id,version,fingerprint FROM pinoria_garden_root_versions WHERE actor_id=? AND request_key=?":"SELECT id,item_id,version,fingerprint FROM pinoria_garden_catalog_log WHERE actor_id=? AND request_key=?").bind(actor,c.requestKey).first<{id:string;item_id:string;version:number;fingerprint:string}>();
    if(!r)return null;
    requireValid(r.fingerprint===fingerprint);
    return {id:r.id,itemId:r.item_id,version:r.version};
   };
   const prior=await replay();if(prior)return prior;
   const statements:D1PreparedStatement[]=[];
   const itemId=c.action==="create"?createCanonicalId<"pinoria_garden_item">():c.itemId;
   const old=c.action==="create"?null:await latest(itemId);
   if(c.action==="create"){
    requireValid(/^[A-Za-z0-9_.-]{1,120}$/.test(c.key)&&(roots?["ELEMENT","REGION","LAYOUT","ACTIVITY","WEATHER","ENCOUNTER"]:["SEED","CROP","MATERIAL","EXPERT","POT","DECOR"]).includes(c.kind));
    if(roots)statements.push(db.prepare("INSERT INTO pinoria_garden_roots(root_id,root_key,kind) VALUES(?,?,?)").bind(itemId,c.key,c.kind));
    else statements.push(db.prepare("INSERT INTO pinoria_garden_items(id,item_key,kind,stack_policy) VALUES(?,?,?,?)").bind(itemId,c.key,c.kind,c.kind==="EXPERT"?"UNIQUE":"QUANTITY"));
   }else requireValid(old&&old.version===c.expected&&old.status!=="RETIRED");
   const version=(old?.version??0)+1;
   const name=c.action==="create"||c.action==="update"?c.name.trim():old?.name;
   const config=c.action==="create"||c.action==="update"?JSON.stringify(c.config):old?.config;
   requireValid(name&&config&&config.length<=65536);
   if(roots&&c.action==="publish"){
    const d=JSON.parse(config) as Record<string, unknown>;
    const root=await db.prepare("SELECT root_key FROM pinoria_garden_roots WHERE root_id=?").bind(itemId).first<{root_key:string}>();
    requireValid(root);
    switch(old?.kind){
     case "ELEMENT":requireValid(["FIRE","WATER","WIND","LIGHTNING","NATURE","ICE","EARTH","METAL"].includes(root.root_key));break;
     case "REGION":requireValid(["AETHERIA","CHROMIA","TERRAVIA","VERDANTIA"].includes(root.root_key));break;
     case "LAYOUT":requireValid(d.lanes===4&&d.slotsPerLane===5);break;
     case "ACTIVITY":requireValid(Array.isArray(d.actions)&&d.actions.length>0&&d.actions.every((x:unknown)=>typeof x==="string"&&["plant","replace","swap","harvest","formation","pot","recipe","fusion","showcase"].includes(x)));break;
     case "WEATHER":case "ENCOUNTER":requireValid(typeof d.ttlMs==="number"&&Number.isSafeInteger(d.ttlMs)&&d.ttlMs>0);break;
     default:requireValid(false);
    }
   }
   if(c.action==="publish"&&old?.kind==="EXPERT"){
    const costs=(JSON.parse(config) as {levelCosts?:unknown}).levelCosts;
    requireValid(costs===undefined||(Array.isArray(costs)&&costs.every((n:unknown)=>typeof n==="number"&&Number.isSafeInteger(n)&&n>0)));
   }
   if(c.action==="publish"&&old?.kind==="SEED"){
    const d=JSON.parse(config) as Omit<Parameters<typeof projectGardenCycles>[0],"firstDueAt"> & {units:number;growthMs:number;firstDelayMs:number;lifecycle:string};
    requireValid(Number.isSafeInteger(d.units)&&d.units>0&&Number.isSafeInteger(d.growthMs)&&d.growthMs>=0);
    if(d.lifecycle==="recurring"){
     requireValid(Number.isSafeInteger(d.firstDelayMs)&&d.firstDelayMs>=0&&typeof d.nextPhaseKey==="string");
     projectGardenCycles({...d,firstDueAt:d.growthMs+d.firstDelayMs},0,0);
    }else requireValid(d.lifecycle==="single");
   }
   const id=createCanonicalId<"garden_catalog_action">(),at=new Date().toISOString();
   const status=c.action==="publish"?"PUBLISHED":c.action==="retire"?"RETIRED":"DRAFT";
   statements.push(db.prepare(roots?"INSERT INTO pinoria_garden_root_versions VALUES(?,?,?,?,?,?,?,?,?,?)":"INSERT INTO pinoria_garden_catalog_log VALUES(?,?,?,?,?,?,?,?,?,?)").bind(id,itemId,version,status,name,config,actor,c.requestKey,fingerprint,at));
   statements.push(new AuditRepository(db).prepareAppend(createAuditEvent(ctx,"GARDEN_CATALOG_"+c.action,"garden_catalog_action",id,{domain,itemId,version,reason:c.reason},undefined,at)));
   try{await db.batch(statements);}catch(error){const raced=await replay();if(raced)return raced;throw error;}
   return {id,itemId,version};
  }
 };
}
