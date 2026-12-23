// PAP-2946 Sky Garden. Internal BO commands. The host resolves Center membership.
import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {createCanonicalId} from "../../../platform/ids/canonical-id";
type Scope={surface:"BO";role:"Founder"|"Manager";actorId:string;centerId:string};
type WindowChange={rootId:string;revision:number;expected:number;requestKey:string;reason:string}&(
 {enabled:true;startMs:number;endMs:number|null}|{enabled:false});
export function gardenActivities(db:D1Database,ctx:RequestContext,authorize:(mode:"read"|"write")=>Promise<Scope>){
 async function scope(mode:"read"|"write"){
  const actor=ctx.actor;
  if(actor?.actorType!=="user"||actor.support)throw new Error("GARDEN_BO_DENIED");
  const s=await authorize(mode);
  if(!s?.centerId||s.surface!=="BO"||s.actorId!==actor.actorId||!["Founder","Manager"].includes(s.role))throw new Error("GARDEN_BO_DENIED");
  return s;
 }
 return {
  async list(){
   const s=await scope("read");
   return (await db.prepare(`SELECT w.id,w.root_id,COALESCE(latest.version,w.revision) AS revision,w.version,w.enabled,w.start_ms,w.end_ms,
    COALESCE(latest.name,r.name) AS name,COALESCE(latest.config,r.config) AS config,
    EXISTS(SELECT 1 FROM pinoria_garden_published_roots p WHERE p.root_id=w.root_id) AS published
    FROM pinoria_garden_windows w JOIN centers c ON c.id=w.center_id AND c.status='active'
    JOIN pinoria_garden_root_versions r ON r.root_id=w.root_id AND r.version=w.revision
    LEFT JOIN pinoria_garden_published_roots latest ON w.enabled=0 AND latest.root_id=w.root_id AND latest.kind='ACTIVITY'
    WHERE w.center_id=? AND NOT EXISTS(SELECT 1 FROM pinoria_garden_windows n WHERE n.center_id=w.center_id
    AND n.root_id=w.root_id AND n.version>w.version)
    UNION ALL
    SELECT NULL,p.root_id,p.version,0,0,NULL,NULL,p.name,p.config,1
    FROM pinoria_garden_published_roots p JOIN centers c ON c.id=? AND c.status='active'
    WHERE p.kind='ACTIVITY' AND NOT EXISTS(SELECT 1 FROM pinoria_garden_windows w
      WHERE w.center_id=c.id AND w.root_id=p.root_id)
    ORDER BY 2`).bind(s.centerId,s.centerId).all()).results;
  },
  async change(c:WindowChange){
   const s=await scope("write");
   if(!c.requestKey.trim()||c.requestKey.length>160||!c.reason.trim()||c.reason.length>1000||typeof c.enabled!=="boolean"||
    !Number.isSafeInteger(c.expected)||c.expected<0||!Number.isSafeInteger(c.revision)||c.revision<1||
    (c.enabled&&(!Number.isSafeInteger(c.startMs)||c.startMs<0||(c.endMs!==null&&(!Number.isSafeInteger(c.endMs)||c.endMs<=c.startMs)))))
    throw new Error("GARDEN_WINDOW_INVALID");
   // Match semantic fields even if a transport serializes them in a different order.
   const identity=(center:string,input:WindowChange)=>JSON.stringify([center,input.rootId,input.revision,input.expected,input.enabled,
    input.enabled?input.startMs:null,input.enabled?input.endMs:null,input.reason,input.requestKey]);
   const fingerprint=JSON.stringify([s.centerId,c]);
   async function replay(){
    const row=await db.prepare("SELECT id,version,fingerprint FROM pinoria_garden_windows WHERE actor_id=? AND request_key=?")
     .bind(s.actorId,c.requestKey).first<{id:string;version:number;fingerprint:string}>();
    if(!row)return null;
    const [center,original]=JSON.parse(row.fingerprint) as [string,WindowChange]; if(identity(center,original)!==identity(s.centerId,c))throw new Error("GARDEN_WINDOW_CONFLICT");
    return {id:row.id,version:row.version};
   }
   const prior=await replay();if(prior)return prior;
   const id=createCanonicalId<"garden_window">(),version=c.expected+1;
   const write=db.prepare("INSERT INTO pinoria_garden_windows VALUES(?,?,?,?,?,?,?,?,?,?,?)")
    .bind(id,s.centerId,c.rootId,c.revision,version,c.enabled?1:0,c.enabled?c.startMs:Date.now(),c.enabled?c.endMs:null,s.actorId,c.requestKey,fingerprint);
   const audit=new AuditRepository(db).prepareAppend(createAuditEvent(ctx,c.enabled?"GARDEN_OPEN":"GARDEN_CLOSE","garden_window",id,
    {centerId:s.centerId,rootId:c.rootId,revision:c.revision,version,reason:c.reason}));
   try{await db.batch([write,audit]);}catch(error){const raced=await replay();if(raced)return raced;throw error;}
   return {id,version};
  }
 };
}
