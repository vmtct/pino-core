import {isCanonicalId} from '../../../platform/ids/canonical-id';
import type {NormalizedMissionDefinition} from '../domain/mission-definition';
interface Row {id:string;code:string;category:string;status:string;reconciliation_status:string;version:number;prerequisite_mission_id:string|null;prerequisite_code_snapshot:string|null}
const query=`WITH RECURSIVE chain(id) AS (
 SELECT ? UNION SELECT m.prerequisite_mission_id FROM chain c JOIN learning_missions m ON m.id=c.id
 WHERE m.prerequisite_mission_id IS NOT NULL
 ) SELECT m.id,m.code,m.category,m.status,m.reconciliation_status,m.version,m.prerequisite_mission_id,m.prerequisite_code_snapshot
 FROM chain c JOIN learning_missions m ON m.id=c.id ORDER BY m.id`;
/** Only resolve a canonical Staff Training edge; other diagnostics and categories are preserved.
 * The returned guard must be included in the versioned catalog write batch. */
export async function prepareStaffMissionCatalogPrerequisite<T extends Pick<NormalizedMissionDefinition,'category'|'prerequisiteMissionId'|'prerequisiteCodeSnapshot'|'diagnostics'|'reconciliation'>>(
 db:D1Database,missionId:string,data:T,
):Promise<{data:Omit<T,'reconciliation'|'diagnostics'>&Pick<NormalizedMissionDefinition,'reconciliation'|'diagnostics'>;assertions:D1PreparedStatement[]}>{
 const unchanged={data,assertions:[] as D1PreparedStatement[]};
 const root=data.prerequisiteMissionId;
 if(data.category!=='Staff Training'||!root||!isCanonicalId(root)||root===missionId)return unchanged;
 const rows=(await db.prepare(query).bind(root).all<Row>()).results;
 if(rows.length===0||rows.length>100)return unchanged;
 const byId=new Map(rows.map(r=>[r.id,r]));
 const seen=new Set([missionId]);let next:string|null=root;
 let expectedCode=data.prerequisiteCodeSnapshot;
 while(next!==null){
  if(seen.has(next)||!isCanonicalId(next))return unchanged;
  seen.add(next);
  const row=byId.get(next);
  if(!row||row.category!=='Staff Training'||row.status!=='ACTIVE'||row.reconciliation_status!=='READY'
   ||!Number.isSafeInteger(row.version)||row.version<1||(expectedCode!==null&&expectedCode!==row.code))return unchanged;
  if(row.prerequisite_mission_id===null&&row.prerequisite_code_snapshot!==null)return unchanged;
  next=row.prerequisite_mission_id;expectedCode=row.prerequisite_code_snapshot;
 }
 const diagnostics=data.diagnostics.filter(x=>x!=='PREREQUISITE_UNRESOLVED');
 const snapshot=JSON.stringify(rows.map(r=>[r.id,r.code,r.category,r.status,r.reconciliation_status,r.version,r.prerequisite_mission_id,r.prerequisite_code_snapshot]));
 const assertion=db.prepare(`WITH observed AS (${query}),actual AS (
 SELECT json_group_array(json_array(id,code,category,status,reconciliation_status,version,prerequisite_mission_id,prerequisite_code_snapshot)) rows_json FROM observed)
 SELECT CASE WHEN rows_json=json(?) THEN 1 ELSE json_extract('!','$') END AS guard_ok FROM actual`).bind(root,snapshot);
 return {data:{...data,diagnostics,reconciliation:diagnostics.length?'PENDING':'READY'},assertions:[assertion]};
}
