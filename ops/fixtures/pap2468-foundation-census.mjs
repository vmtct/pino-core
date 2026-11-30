/** Read-only known foundation census verifier. Never a lock, writer, or auth grant. */
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const pack=JSON.parse(readFileSync(new URL('./pap2468-foundation-pack.json',import.meta.url),'utf8'));
const SHA=/^[0-9a-f]{40}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CID=/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const REF=/^PAP-[1-9]\d*#[1-9]\d*$/;
function check(b,msg){if(!b)throw Error(msg);}
function exact(obj,keys){check(obj&&Object.getPrototypeOf(obj)===Object.prototype&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k)),'INVALID_FIELDS');}
function valid(s,re){return typeof s==='string'&&re.test(s);}
function iso(s){check(typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s,'INVALID_INSTANT');return Date.parse(s);}
function day(start,n){return new Date(Date.parse(start+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);}
function unique(rows){return new Set(rows.map(r=>r.id)).size===rows.length;}
const targetKeys=['environment','cell','databaseId','coreSha','teamSha'];
const metaKeys=['changed_db','rows_written','changes'];
const deploymentKeys=['deployment','version','annotation'];
function binding(d,sha){exact(d,deploymentKeys);check(valid(d.deployment,UUID)&&valid(d.version,UUID)&&typeof d.annotation==='string'&&d.annotation.split(/\s+/).filter(x=>x.startsWith('sha=')).length===1&&d.annotation.split(/\s+/).includes('sha='+sha),'DEPLOYMENT_MISMATCH');}
function groupKey(r){return JSON.stringify([r.learning_space_id,r.path_program_id,r.delivery_topology,r.optimal_concurrent_capacity,r.hard_concurrent_capacity,r.default_participation_minutes]);}
/**
 * Input is a bounded census obtained by an authorized operator on the exact official staging binding.
 * Never promotes an aggregate schedule match into individual class provenance.
 */
export function evaluateFoundation({target,asOf,proof}){
 exact(target,targetKeys);
 check(target.environment===pack.environment&&target.cell===pack.cell&&target.databaseId===pack.databaseId&&valid(target.coreSha,SHA)&&valid(target.teamSha,SHA),'TARGET_MISMATCH');
 exact(proof,['environment','databaseId','core','team','centerRows','roomRows','termRows','weekRows','scheduleRows','overlapRows','observedAt',...metaKeys]);
 check(proof.environment===target.environment&&proof.databaseId===target.databaseId,'PROVIDER_TARGET_MISMATCH');
 binding(proof.core,target.coreSha);binding(proof.team,target.teamSha);
 const now=iso(asOf),seen=iso(proof.observedAt);check(seen<=now&&now-seen<=15*60000,'STALE_OR_FUTURE_CENSUS');
 check(proof.changed_db===false&&proof.rows_written===0&&proof.changes===0,'NOT_READ_ONLY');
 for(const [key,max] of Object.entries({centerRows:1,roomRows:5,termRows:1,weekRows:13,scheduleRows:60,overlapRows:1}))check(Array.isArray(proof[key])&&proof[key].length<=max,'INVALID_CENSUS_BOUND');
 check(unique(proof.roomRows)&&unique(proof.weekRows),'DUPLICATE_ID');
 const center=proof.centerRows[0];
 if(center)exact(center,['id','status','time_zone']);
 const centerOK=!!center&&center.id===pack.center.id&&center.status===pack.center.status&&center.time_zone===pack.center.timeZone;
 for(const row of proof.roomRows){exact(row,['id','center_id','status','optimal_concurrent_capacity','hard_concurrent_capacity','version']);check(pack.spaces.some(s=>s.id===row.id)&&row.center_id===pack.center.id,'FOREIGN_ROOM');}
 const rooms=pack.spaces.map(s=>{const r=proof.roomRows.find(x=>x.id===s.id);const verified=!!r&&r.status==='ACTIVE'&&r.optimal_concurrent_capacity===s.capacity&&r.hard_concurrent_capacity===s.capacity&&Number.isSafeInteger(r.version)&&r.version>0;return {key:s.key,id:s.id,status:!centerOK?'DEPENDENCY_BLOCKED':verified?'METADATA_VERIFIED':r?'DRIFT':'MISSING',...(verified?{version:r.version}:{}),sourceReceipt:pack.provenance.rooms};});
 const t=proof.termRows[0];if(t)exact(t,['id','code','start_date','end_date','scope_type']);
 const termOK=!!t&&t.id===pack.term.id&&t.code===pack.term.code&&t.start_date===pack.term.start&&t.end_date===pack.term.end&&t.scope_type===pack.term.scope;
 const weekMap=new Map();
 for(const w of proof.weekRows){exact(w,['id','term_id','code','ordinal','start_date','end_date','rhythm_key']);check(w.term_id===pack.term.id&&valid(w.id,CID)&&Number.isSafeInteger(w.ordinal)&&!weekMap.has(w.ordinal),'INVALID_WEEK_RELATION');weekMap.set(w.ordinal,w);}
 const weeks=pack.term.weekIds.map((id,i)=>{const n=i+1,w=weekMap.get(n),verified=!!w&&w.id===id&&w.code===pack.term.code+String(n).padStart(2,'0')&&w.start_date===day(pack.term.start,i*7)&&w.end_date===day(pack.term.start,i*7+6)&&w.rhythm_key===pack.term.rhythm;return {id,ordinal:n,status:!termOK?'DEPENDENCY_BLOCKED':verified?'METADATA_VERIFIED':w?'DRIFT':'MISSING'};});
 const extraWeeks=proof.weekRows.filter(w=>w.ordinal<1||w.ordinal>pack.term.weekIds.length).length;
 const knownGroups=pack.scheduleGroups.map(g=>({...g,learning_space_id:pack.spaces.find(s=>s.key===g.space).id}));
 const seenKeys=new Set();let totalActive=0;
 for(const r of proof.scheduleRows){
  exact(r,['learning_space_id','path_program_id','delivery_topology','optimal_concurrent_capacity','hard_concurrent_capacity','default_participation_minutes','count']);
  check(pack.spaces.some(s=>s.id===r.learning_space_id)&&valid(r.path_program_id,CID)&&['FIXED_COHORT','FLEXIBLE_STUDIO','OVERLAPPING_COHORT'].includes(r.delivery_topology)&&Number.isSafeInteger(r.count)&&r.count>0&&r.count<=10000&&Number.isSafeInteger(r.optimal_concurrent_capacity)&&r.optimal_concurrent_capacity>0&&(r.hard_concurrent_capacity===null||Number.isSafeInteger(r.hard_concurrent_capacity)&&r.hard_concurrent_capacity>=r.optimal_concurrent_capacity)&&(r.default_participation_minutes===null||Number.isSafeInteger(r.default_participation_minutes)&&r.default_participation_minutes>0),'INVALID_SCHEDULE_GROUP');
  const key=groupKey(r);check(!seenKeys.has(key),'DUPLICATE_GROUP');seenKeys.add(key);totalActive+=r.count;
 }
 check(proof.scheduleRows.length<60,'TRUNCATED_SCHEDULE');
 const expectedKey=g=>JSON.stringify([g.learning_space_id,g.pathId,'FIXED_COHORT',g.capacity,g.capacity,g.minutes]);
 const groups=knownGroups.map(g=>{const r=proof.scheduleRows.find(x=>groupKey(x)===expectedKey(g));const room=rooms.find(x=>x.key===g.space);return {space:g.space,pathId:g.pathId,expected:g.count,observed:r?.count??0,status:room.status!=='METADATA_VERIFIED'?'DEPENDENCY_BLOCKED':r?.count===g.count?'SHAPE_MATCH':r?'COUNT_DRIFT':'MISSING'};});
 const extras=proof.scheduleRows.filter(r=>!knownGroups.some(g=>groupKey(r)===expectedKey(g))).map(r=>({space:pack.spaces.find(s=>s.id===r.learning_space_id).key,pathId:r.path_program_id,count:r.count,capacity:r.optimal_concurrent_capacity,status:'UNREGISTERED_RETAIN'}));
 const overlap=proof.overlapRows[0];if(overlap)exact(overlap,['overlapping_pairs']);
 check(overlap&&Number.isSafeInteger(overlap.overlapping_pairs)&&overlap.overlapping_pairs>=0,'OVERLAP_UNVERIFIED');
 const scheduleOK=groups.every(g=>g.status==='SHAPE_MATCH')&&overlap.overlapping_pairs===0;
 const metadataOK=centerOK&&rooms.every(r=>r.status==='METADATA_VERIFIED')&&termOK&&weeks.every(w=>w.status==='METADATA_VERIFIED')&&extraWeeks===0&&scheduleOK;
 const digest=createHash('sha256').update(JSON.stringify({target,proof})).digest('hex');
 return {contract:'PAP2468_FOUNDATION_CENSUS_V1',packKey:pack.packKey,disposition:metadataOK?'FOUNDATION_METADATA_MATCH':'FOUNDATION_REVALIDATE',target,observedAt:proof.observedAt,evidenceDigest:digest,evidenceClass:'OPERATOR_SUPPLIED_PROVIDER_CENSUS',provenance:pack.provenance,center:{id:pack.center.id,status:centerOK?'METADATA_VERIFIED':'DRIFT_OR_MISSING'},rooms,term:{id:pack.term.id,status:termOK?'METADATA_VERIFIED':'DRIFT_OR_MISSING',weeks,extraWeeks},schedule:{groups,totalActive,matchedCount:groups.filter(g=>g.status==='SHAPE_MATCH').reduce((n,g)=>n+g.observed,0),extras,overlapPairs:overlap.overlapping_pairs,individualClassProvenance:'NOT_VERIFIED'},fixtureDisposition:'RETAIN',readerEntitlement:'NOT_VERIFIED',mutationAuthorized:false,resourceLease:'NOT_ACQUIRED',e2e:'NOT_RUN'};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{check(process.argv.length===4&&process.argv[2]==='--input','USAGE');const x=JSON.parse(readFileSync(resolve(process.argv[3]),'utf8'));exact(x,['target','asOf','proof']);process.stdout.write(JSON.stringify(evaluateFoundation(x),null,2)+'\n');}
 catch(e){process.stderr.write('PAP2468_FOUNDATION_CENSUS_REJECTED:'+e.message+'\n');process.exitCode=1;}
}
