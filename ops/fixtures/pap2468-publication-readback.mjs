/** PAP-2468 — known synthetic publication metadata readback; never member authorization. */
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const CANONICAL = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA = /^[0-9a-f]{40}$/;
const REF = /^PAP-[1-9][0-9]*#[1-9][0-9]*$/;
const TARGET = Object.freeze({environment:'staging',cell:'official-staging',databaseName:'pino-core-staging',databaseId:'a1eb92f1-66b8-4f03-a01b-73dfec1480f4',mediaBucket:'pino-member-media-staging'});
const MAX_AGE = 15 * 60 * 1000;
const MATCH_FLAGS = ['order_matches','submitted_pin_matches','protected_media_metadata_matches','editorial_audit_matches','submission_audit_matches'];
const ROW_FIELDS = ['post_id','subject_person_id','student_id','center_id','program_key','submitted_version','editorial_version','attachment_id','position','source_position','editorial_action','expected_media_count',...MATCH_FLAGS];
const own = (x,k)=>Object.hasOwn(x,k);
const str = (s,r)=>typeof s==='string'&&r.test(s);
function assert(condition,code){if(!condition)throw new Error(code);}
function exact(x,fields){
 assert(x&&typeof x==='object'&&!Array.isArray(x)&&Object.getPrototypeOf(x)===Object.prototype&&
 Object.keys(x).length===fields.length&&fields.every(k=>own(x,k)),'INVALID_FIELDS');
}
function instant(s){
 assert(typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s,'INVALID_INSTANT');
 return Date.parse(s);
}
function target(t){
 exact(t,[...Object.keys(TARGET),'coreSha','teamSha']);
 assert(Object.entries(TARGET).every(([k,v])=>t[k]===v)&&str(t.coreSha,SHA)&&str(t.teamSha,SHA),'UNADMITTED_TARGET');
}
function fixture(f){
 exact(f,['producerReceipt','postId','personId','studentId','centerId','programKey','submittedVersion','editorialVersion','attachmentIds']);
 assert(str(f.producerReceipt,REF)&&[f.postId,f.personId,f.centerId].every(x=>str(x,CANONICAL))&&
 ((f.programKey==='AFTERSCHOOL'&&str(f.studentId,CANONICAL))||(f.programKey==='MYTIME'&&f.studentId===null))&&
 Number.isSafeInteger(f.submittedVersion)&&f.submittedVersion>=2&&Number.isSafeInteger(f.editorialVersion)&&f.editorialVersion>f.submittedVersion&&
 Array.isArray(f.attachmentIds)&&f.attachmentIds.length>=1&&f.attachmentIds.length<=5&&
 f.attachmentIds.every(x=>str(x,CANONICAL))&&new Set(f.attachmentIds).size===f.attachmentIds.length,'INVALID_FIXTURE');
}
/** Only a fixed parameterized SELECT. Invoker must authorize and prove synthetic provenance before executing. */
const BASE_SQL = "SELECT p.post_id,p.subject_person_id,p.student_id,p.center_id,p.program_key,\n p.submitted_version,p.editorial_version,m.attachment_id,m.position,m.source_position,e.action AS editorial_action,\n json_array_length(e.media_order_json) AS expected_media_count,\n CASE WHEN json_extract(e.media_order_json,'$['||(m.position-1)||']')=m.attachment_id THEN 1 ELSE 0 END AS order_matches,\n CASE WHEN s.attachment_id=m.attachment_id AND s.attachment_version=m.attachment_version AND s.media_asset_id=m.media_asset_id THEN 1 ELSE 0 END AS submitted_pin_matches,\n CASE WHEN a.state='READY' AND a.bucket=? AND length(a.storage_etag)>0 AND length(a.storage_version)>0 AND z.provider='r2' AND z.status='ready' AND z.delivery_class='PROTECTED_MEMBER' AND z.bucket=a.bucket AND z.object_key=a.object_key AND z.mime_type=a.mime_type AND z.byte_size=a.byte_size AND z.checksum_sha256=a.checksum_sha256 THEN 1 ELSE 0 END AS protected_media_metadata_matches,\n CASE WHEN ea.actor_type='user' AND ea.actor_id=e.actor_id AND ea.action=CASE e.action WHEN 'PUBLISH' THEN 'piner.post.published' WHEN 'REPUBLISH' THEN 'piner.post.republished' ELSE 'piner.post.hidden' END AND ea.subject_type='piner_post_draft' AND ea.subject_id=p.post_id AND ea.outcome='succeeded' AND ea.occurred_at=e.occurred_at AND json_extract(ea.payload_json,'$.centerId')=p.center_id AND json_extract(ea.payload_json,'$.submittedVersion')=p.submitted_version AND json_extract(ea.payload_json,'$.toVersion')=p.editorial_version THEN 1 ELSE 0 END AS editorial_audit_matches,\n CASE WHEN sa.actor_type='user' AND sa.actor_id=sub.submitted_by_user_id AND sa.action='piner.post.submitted' AND sa.subject_type='piner_post_draft' AND sa.subject_id=p.post_id AND sa.outcome='succeeded' AND sa.occurred_at=sub.submitted_at AND json_extract(sa.payload_json,'$.centerId')=p.center_id AND json_extract(sa.payload_json,'$.personId')=p.subject_person_id AND json_extract(sa.payload_json,'$.programKey')=p.program_key AND json_extract(sa.payload_json,'$.toVersion')=p.submitted_version THEN 1 ELSE 0 END AS submission_audit_matches\n FROM piner_post_current_publication p\n JOIN piner_post_editorial_events e ON e.post_id=p.post_id AND e.editorial_version=p.editorial_version AND e.submitted_version=p.submitted_version\n JOIN piner_post_submissions sub ON sub.post_id=p.post_id AND sub.submitted_version=p.submitted_version\n JOIN audit_events ea ON ea.id=e.audit_event_id JOIN audit_events sa ON sa.id=sub.audit_event_id\n JOIN piner_post_publication_media m ON m.post_id=p.post_id AND m.editorial_version=p.editorial_version AND m.submitted_version=p.submitted_version\n JOIN piner_post_submission_media s ON s.post_id=m.post_id AND s.submitted_version=m.submitted_version AND s.position=m.source_position\n JOIN piner_post_attachments a ON a.id=m.attachment_id AND a.post_id=p.post_id AND a.center_id=p.center_id AND a.student_id IS p.student_id AND a.version=m.attachment_version AND a.media_asset_id=m.media_asset_id\n JOIN media_assets z ON z.id=a.media_asset_id\n WHERE p.post_id=? AND p.subject_person_id=? AND p.student_id IS ? AND p.center_id=? AND p.program_key=?\n ORDER BY m.position LIMIT 6";
export function buildPublicationMetadataReadback(t,f){
 target(t);fixture(f);
 const sql=f.programKey==='MYTIME'?BASE_SQL.replace('p.student_id IS ?','p.student_id IS NULL'):BASE_SQL;
 const params=[t.mediaBucket,f.postId,f.personId,...(f.studentId===null?[]:[f.studentId]),f.centerId,f.programKey];
 return {sql,params,mutationAuthorized:false};
}
/** Evaluate a provider response already acquired by an authorized operator; no network or SQL execution here. */
export function verifyPublicationMetadata({target:expected,fixture:expectedFixture,asOf,proof}){
 target(expected);fixture(expectedFixture);
 const now=instant(asOf), f=expectedFixture;
 exact(proof,['target','observedAt','bindingCheckedAt','coreDeploymentId','teamDeploymentId','bindingVerified','rows','meta']);
 target(proof.target);
 const observed=instant(proof.observedAt),bound=instant(proof.bindingCheckedAt);
 assert(Object.keys(expected).every(k=>expected[k]===proof.target[k])&&proof.bindingVerified===true&&
 str(proof.coreDeploymentId,UUID)&&str(proof.teamDeploymentId,UUID),'TARGET_OR_BINDING_MISMATCH');
 assert(bound<=observed&&observed<=now&&now-bound<=MAX_AGE,'STALE_OR_FUTURE_READBACK');
 exact(proof.meta,['changed_db','rows_written','changes']);
 assert(proof.meta.changed_db===false&&proof.meta.rows_written===0&&proof.meta.changes===0,'NOT_READ_ONLY');
 assert(Array.isArray(proof.rows)&&proof.rows.length===f.attachmentIds.length,'PUBLICATION_MISSING_OR_MEDIA_INCOMPLETE');
 const sourcePositions=new Set();
 for(const [i,r] of proof.rows.entries()){
  exact(r,ROW_FIELDS);
  assert(r.post_id===f.postId&&r.subject_person_id===f.personId&&r.student_id===f.studentId&&r.center_id===f.centerId&&r.program_key===f.programKey&&
   r.submitted_version===f.submittedVersion&&r.editorial_version===f.editorialVersion,'PUBLICATION_SCOPE_OR_REVISION_MISMATCH');
  assert(r.editorial_action==='PUBLISH'||r.editorial_action==='REPUBLISH','NOT_CURRENT_PUBLICATION');
  assert(r.editorial_action!=='PUBLISH'||r.editorial_version===r.submitted_version+1,'INVALID_PUBLISH_VERSION');
  assert(r.expected_media_count===f.attachmentIds.length&&r.attachment_id===f.attachmentIds[i]&&r.position===i+1&&
   Number.isSafeInteger(r.source_position)&&r.source_position>=1&&r.source_position<=5&&!sourcePositions.has(r.source_position),'MEDIA_ORDER_MISMATCH');
  sourcePositions.add(r.source_position);
  assert(MATCH_FLAGS.every(k=>r[k]===1),'PROVENANCE_OR_MEDIA_METADATA_MISMATCH');
 }
 const digest=createHash('sha256').update(JSON.stringify({target:expected,fixture:f,observedAt:proof.observedAt,
  bindingCheckedAt:proof.bindingCheckedAt,coreDeploymentId:proof.coreDeploymentId,teamDeploymentId:proof.teamDeploymentId,
  rows:proof.rows.map(r=>ROW_FIELDS.map(k=>r[k])),meta:[false,0,0]})).digest('hex');
 return {contract:'PAP2468_PUBLICATION_METADATA_V1',disposition:'PRODUCER_METADATA_VERIFIED',evidenceClass:'OPERATOR_SUPPLIED_PROVIDER_READBACK',
  sourceReceipt:f.producerReceipt,postId:f.postId,editorialVersion:f.editorialVersion,attachmentCount:f.attachmentIds.length,observedAt:proof.observedAt,
  evidenceDigest:digest,fixtureDisposition:'RETAIN',readerEntitlement:'NOT_VERIFIED',protectedMediaBytes:'NOT_VERIFIED',e2e:'NOT_RUN',mutationAuthorized:false};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  assert(process.argv.length===4&&process.argv[2]==='--input','USAGE_INPUT_REQUIRED');
  const input=JSON.parse(readFileSync(resolve(process.argv[3]),'utf8'));
  exact(input,['target','fixture','asOf','proof']);
  process.stdout.write(JSON.stringify(verifyPublicationMetadata(input),null,2)+'\n');
 }catch(e){process.stderr.write('PAP2468_PUBLICATION_READBACK_REJECTED\n');process.exitCode=1;}
}
