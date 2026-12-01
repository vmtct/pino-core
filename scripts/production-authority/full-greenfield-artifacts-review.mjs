// PAP-1017 Option A. Artifact consistency only, NOT a trusted provenance producer.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {verifyFreshSchema} from './fresh-d1-preflight.mjs';
import {reviewProposedGreenfieldBindings} from './full-greenfield-storage-review.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const sha=/^[a-f0-9]{40}$/, digest=/^[a-f0-9]{64}$/, uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const bucket=/^[a-z0-9][a-z0-9-]{1,62}$/;
const valid=(r,x)=>typeof x==='string'&&r.test(x);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const names=['access_users','access_roles','access_role_assignments','access_staff_password_credentials','persons','centers','workforce_staff_members','workforce_staff_registration_requests','parent_users','student_profiles','subscriptions','running_classes','access_bootstrap_state','access_person_view_sessions','delivery_opening_evidence_events','delivery_checklist_item_revisions','delivery_running_class_checklist_revisions','delivery_class_checklist_snapshots','pinoria_guest_house_visits','pinoria_guest_house_visit_receipts'];
export function reviewFullGreenfieldArtifacts({expected,baselineConfig,proposedConfig,bundle,migrations,observed}={}){
 const out=(status,reason,evidence)=>({status,reason,...(evidence?{evidence}:{}),provenanceVerified:false,releaseAuthorized:false,deployable:false,rollbackAuthorized:false,reopenAuthorized:false,deleteAuthorized:false});
 const hold=reason=>out('HOLD',reason);
 const e=expected,o=observed;
 if(!obj(e)||!obj(o)||![baselineConfig,proposedConfig,bundle].every(Buffer.isBuffer)||!bundle.length||!Array.isArray(migrations)||!migrations.length)return hold('INPUT_MISSING');
 if(e.mode!=='FULL_GREENFIELD'||e.mediaBindingPolicy!=='RETAIN_PUBLIC_MEDIA'||e.retainAllR2!==true||e.noLegacyIdentityTransfer!==true||!valid(sha,e.sourceSha)||o.currentMain!==e.sourceSha||o.sourceSha!==e.sourceSha)return hold('SOURCE_OR_POLICY_DRIFT');
 const {baseline:b,target:t}=e;
 if(!obj(b)||!obj(t)||!valid(uuid,b.DB)||!valid(uuid,t.DB)||t.DB===b.DB||typeof t.databaseName!=='string'||!t.databaseName||t.MEDIA!==b.MEDIA||![b.MEDIA,b.STAFF_DOCUMENTS,t.MEMBER_MEDIA,t.STAFF_DOCUMENTS,e.unusedMedia].every(x=>valid(bucket,x))||new Set([b.MEDIA,b.STAFF_DOCUMENTS,t.MEMBER_MEDIA,t.STAFF_DOCUMENTS,e.unusedMedia]).size!==5)return hold('TARGET_ISOLATION');
 const actual={baselineConfigDigest:hash(baselineConfig),bindingConfigDigest:hash(proposedConfig),bundleDigest:hash(bundle)};
 if(!Object.keys(actual).every(k=>valid(digest,e[k])&&actual[k]===e[k]))return hold('ARTIFACT_BYTE_DRIFT');
 let base,overlay;
 try{base=JSON.parse(baselineConfig.toString('utf8'));overlay=JSON.parse(proposedConfig.toString('utf8'));}catch{return hold('CONFIG_PARSE_FAILED');}
 const p=base?.env?.production;
 if(!obj(p)||p.name!=='pino-core'||p.workers_dev!==false||p.preview_urls!==false||p.vars?.APP_ENV!=='production'||Object.hasOwn(p.vars,'MEMBER_MEDIA_BUCKET_IDENTITY')||!Array.isArray(p.d1_databases)||p.d1_databases.length!==1||p.d1_databases[0].binding!=='DB'||p.d1_databases[0].database_id!==b.DB||!Array.isArray(p.r2_buckets)||p.r2_buckets.length!==2||p.r2_buckets.filter(x=>x.binding==='MEDIA'&&x.bucket_name===b.MEDIA).length!==1||p.r2_buckets.filter(x=>x.binding==='STAFF_DOCUMENTS'&&x.bucket_name===b.STAFF_DOCUMENTS).length!==1)return hold('BASELINE_CONFIG_DRIFT');
 const intended=structuredClone(base),z=intended.env.production;
 z.d1_databases[0].database_id=t.DB;z.d1_databases[0].database_name=t.databaseName;
 z.r2_buckets.find(x=>x.binding==='STAFF_DOCUMENTS').bucket_name=t.STAFF_DOCUMENTS;
 z.r2_buckets.push({binding:'MEMBER_MEDIA',bucket_name:t.MEMBER_MEDIA});z.vars.MEMBER_MEDIA_BUCKET_IDENTITY=t.MEMBER_MEDIA;
 if(!equal(intended,overlay))return hold('UNAPPROVED_CONFIG_DELTA');
 if(reviewProposedGreenfieldBindings({...e,target:{DB:t.DB,MEDIA:t.MEDIA,MEMBER_MEDIA:t.MEMBER_MEDIA,STAFF_DOCUMENTS:t.STAFF_DOCUMENTS}},{DB:t.DB,MEDIA:t.MEDIA,MEMBER_MEDIA:t.MEMBER_MEDIA,STAFF_DOCUMENTS:t.STAFF_DOCUMENTS,MEMBER_MEDIA_BUCKET_IDENTITY:z.vars.MEMBER_MEDIA_BUCKET_IDENTITY,publicOrigin:'https://assets.pinohouse.art',workersDev:z.workers_dev,previewUrls:z.preview_urls}).status!=='REVIEW_BINDINGS_ONLY')return hold('BINDING_REVIEW_HOLD');
 if(!migrations.every(m=>obj(m)&&valid(/^\d{4}_[a-zA-Z0-9_]+\.sql$/,m.name)&&Buffer.isBuffer(m.bytes)))return hold('MIGRATION_SHAPE');
 const manifest=migrations.map(m=>({name:m.name,sha256:hash(m.bytes)})),ordered=manifest.map(m=>m.name);
 if(new Set(ordered).size!==ordered.length||!equal(ordered,[...ordered].sort())||!equal(ordered,o.ledger)||e.migrationCount!==ordered.length)return hold('ORDERED_LEDGER_DRIFT');
 const schemaDigest=hash(JSON.stringify(manifest));if(schemaDigest!==e.schemaDigest)return hold('MIGRATION_BYTE_DRIFT');
 if(o.databaseBindings!==0||o.quickCheck!=='ok'||o.temporaryRebuildTables!==0||!names.every(n=>o.counts?.[n]===0))return hold('CANDIDATE_NOT_BLANK_OR_ISOLATED');
 const schema=verifyFreshSchema({sha:e.sourceSha,digest:schemaDigest,names:ordered},{sha:e.sourceSha,digest:e.schemaDigest,candidateDbId:t.DB,liveDbId:b.DB},o);
 if(schema.status!=='PASS_SCHEMA_ONLY')return hold('SCHEMA_REVIEW_HOLD');
 const evidence={sourceSha:e.sourceSha,...actual,schemaDigest,migrationCount:ordered.length,candidateDbId:t.DB,liveDbId:b.DB,blankTables:names.length};
 return out('REVIEW_ARTIFACT_CONSISTENCY_ONLY','ARTIFACTS_AND_SUPPLIED_OBSERVATION_MATCH',evidence);
}
