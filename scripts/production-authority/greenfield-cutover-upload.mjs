// PAP-1017 Production Preflight. Bind exact reviewed Core bundle bytes to
// the immutable cutover manifest and prepare a non-serving version upload.
// No provider credential, process execution or upload authority here.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {pinGreenfieldSourceArtifacts} from './greenfield-release-manifest-review.mjs';
import {buildCandidateVersionMarker} from './greenfield-cutover-version-readback.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const check=(ok,reason)=>{if(!ok)throw Error('CUTOVER_'+reason);};
const flags=Object.freeze({releaseAuthorized:false,deployable:false,uploadAuthorized:false,reopenAuthorized:false,rollbackAuthorized:false,deleteAuthorized:false,providerEvidenceVerified:false});
export function prepareCutoverUpload({manifest,manifestSha256,runId,review,configBytes,bundleBytes}={}){
 const marker=buildCandidateVersionMarker({manifest,manifestSha256,runId});
 const source=manifest.sourceManifest;
 check(hash(JSON.stringify(source))===manifest.sourceManifestSha256&&manifest.providerEvidenceVerified===false,'SOURCE_MANIFEST_DRIFT');
 const {producer,consumer}=source.artifacts??{};
 check(producer&&consumer,'ARTIFACT_PINS_MISSING');
 let pinned;
 try{
   pinned=pinGreenfieldSourceArtifacts({CORE_SHA:source.source.core,SOURCE_RUN_ID:String(producer.runId),SOURCE_ARTIFACT_ID:String(producer.artifactId),REVIEW_RUN_ID:String(consumer.runId),REVIEW_ARTIFACT_ID:String(consumer.artifactId)},review);
 }catch{throw Error('CUTOVER_ARTIFACT_REVIEW_INVALID');}
 check(equal(pinned,source.artifacts),'ARTIFACT_PIN_DRIFT');
 check(Buffer.isBuffer(configBytes)&&configBytes.length>0&&configBytes.length<=128*1024&&hash(configBytes)===producer.configDigest,'CONFIG_BYTES_DRIFT');
 check(Buffer.isBuffer(bundleBytes)&&bundleBytes.length>0&&bundleBytes.length<=32*1024*1024&&hash(bundleBytes)===producer.bundleDigest,'BUNDLE_BYTES_DRIFT');
 let config;
 try{config=JSON.parse(configBytes.toString('utf8'));}catch{throw Error('CUTOVER_CONFIG_PARSE_FAILED');}
 const p=config?.env?.production,t=source.target;
 check(p?.name==='pino-core'&&p.workers_dev===false&&p.preview_urls===false&&p.vars?.APP_ENV==='production'&&p.vars?.MEMBER_MEDIA_BUCKET_IDENTITY===t.memberMedia&&p.vars?.PINO_GREENFIELD_INGRESS_MODE==='HOLD'&&config.keep_vars===true,'CONFIG_PERIMETER_DRIFT');
 // No route, domain or scheduled trigger mutation in this version-only step.
 const empty=value=>value===undefined||(Array.isArray(value)&&value.length===0);
 for(const v of [config,p])check(empty(v.routes)&&v.route===undefined&&v.triggers===undefined,'CONFIG_ROUTE_OR_TRIGGER_DRIFT');
 check(Array.isArray(p.d1_databases)&&p.d1_databases.length===1&&p.d1_databases[0].binding==='DB'&&p.d1_databases[0].database_id===t.candidateDb,'CONFIG_D1_DRIFT');
 const expected={MEDIA:t.media,MEMBER_MEDIA:t.memberMedia,STAFF_DOCUMENTS:t.staffDocuments};
 check(Array.isArray(p.r2_buckets)&&p.r2_buckets.length===3&&new Set(p.r2_buckets.map(b=>b.binding)).size===3&&p.r2_buckets.every(b=>Object.hasOwn(expected,b.binding)&&b.bucket_name===expected[b.binding]),'CONFIG_R2_DRIFT');
 check(Array.isArray(p.secrets?.required)&&p.secrets.required.length>0&&p.secrets.required.every(v=>typeof v==='string'&&/^[A-Z][A-Z0-9_]+$/.test(v))&&new Set(p.secrets.required).size===p.secrets.required.length&&Object.keys(p.secrets).length===1,'CONFIG_SECRET_CONTRACT_DRIFT');
 // Wrangler 4.124.0 supports this exact prebuilt entry point; do not recompile.
 // The protected caller must materialize these same bytes, use an isolated cwd,
 // pin the installed Wrangler version, and recheck all live gates before upload.
 const args=['versions','upload','bundle/index.js','--config','binding-config.json','--env','production','--no-bundle','--strict','--tag',marker.tag,'--message',marker.message];
 return {kind:'PINO_GREENFIELD_CUTOVER_UPLOAD_INPUT_V1',status:'CUTOVER_UPLOAD_INPUT_REVIEW_ONLY',manifestSha256,coreSha:source.source.core,runId,configSha256:producer.configDigest,bundleSha256:producer.bundleDigest,marker,args,dryRunArgs:[...args,'--dry-run','--outdir','dryrun'],...flags};
}
