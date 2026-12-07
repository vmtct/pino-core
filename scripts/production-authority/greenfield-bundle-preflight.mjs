// PAP-1017 approved Option A, archive-bound dry-run build only.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync,readdirSync,existsSync,mkdirSync,writeFileSync,statSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
const sha=/^[a-f0-9]{40}$/,digest=/^[a-f0-9]{64}$/;
const hash=b=>createHash('sha256').update(b).digest('hex');
const require=(ok,reason)=>{if(!ok)throw Error(reason);};
const baseline={DB:'2f26900d-ffa0-40aa-9d4e-01b72eb4bd71',MEDIA:'pino-media',STAFF_DOCUMENTS:'pino-staff-documents-prod'};
const target={DB:'b7c0f18c-afc2-4f2c-beed-949838d9bbfd',databaseName:'pino-core-cutover-20261127-pap1017',MEDIA:'pino-media',STAFF_DOCUMENTS:'pino-staff-documents-cutover-pap1017',MEMBER_MEDIA:'pino-member-media-cutover-pap1017'};
const valid=(r,v)=>typeof v==='string'&&r.test(v);
export function prepareGreenfieldBundle({sourceEvidence,baselineConfig,migrations,lock,gitLock}){
 const e=sourceEvidence??{}, {evidenceHash,...payload}=e;
 require(e.kind==='PINO_GREENFIELD_SOURCE_PREFLIGHT_V1'&&e.status==='SOURCE_EVIDENCE_ONLY'&&e.repository==='vmtct/pino-core'&&valid(sha,e.sourceSha)&&valid(digest,evidenceHash)&&hash(JSON.stringify(payload))===evidenceHash&&e.providerEvidenceVerified===false&&e.releaseAuthorized===false&&e.deployable===false&&e.rollbackAuthorized===false,'SOURCE_EVIDENCE_INVALID');
 require(['LOCAL_READBACK','HOSTED_WORKFLOW_OBSERVATION'].includes(e.producer?.kind),'PRODUCER_INVALID');
 require(Buffer.isBuffer(baselineConfig)&&hash(baselineConfig)===e.baselineConfigDigest,'BASELINE_BYTE_DRIFT');
 require(Buffer.isBuffer(lock)&&Buffer.isBuffer(gitLock)&&lock.equals(gitLock),'LOCK_BYTE_DRIFT');
 require(Array.isArray(migrations)&&migrations.length===e.migrationCount&&migrations.every(m=>valid(/^\d{4}_[A-Za-z0-9_]+\.sql$/,m.name)&&Buffer.isBuffer(m.bytes)),'SCHEMA_MANIFEST_INVALID');
 const manifest=migrations.map(m=>({name:m.name,sha256:hash(m.bytes)})),names=manifest.map(m=>m.name);
 require(new Set(names).size===names.length&&names.join('|')===[...names].sort().join('|')&&names.at(-1)===e.migrationHead&&hash(JSON.stringify(manifest))===e.schemaDigest,'SCHEMA_BYTE_DRIFT');
 const c=JSON.parse(baselineConfig.toString('utf8')),p=c?.env?.production;
 require(p?.name==='pino-core'&&p.workers_dev===false&&p.preview_urls===false&&p.vars?.APP_ENV==='production'&&!Object.hasOwn(p.vars,'MEMBER_MEDIA_BUCKET_IDENTITY')&&!Object.hasOwn(p.vars,'PINO_GREENFIELD_INGRESS_MODE'),'BASELINE_PERIMETER_DRIFT');
 require(Array.isArray(p.d1_databases)&&p.d1_databases.length===1&&p.d1_databases[0].binding==='DB'&&p.d1_databases[0].database_id===baseline.DB&&p.d1_databases[0].migrations_dir==='migrations','BASELINE_D1_DRIFT');
 require(Array.isArray(p.r2_buckets)&&p.r2_buckets.length===2&&p.r2_buckets.filter(x=>x.binding==='MEDIA'&&x.bucket_name===baseline.MEDIA).length===1&&p.r2_buckets.filter(x=>x.binding==='STAFF_DOCUMENTS'&&x.bucket_name===baseline.STAFF_DOCUMENTS).length===1,'BASELINE_R2_DRIFT');
 const exact=JSON.parse(lock.toString('utf8')).packages?.['node_modules/wrangler']?.version;
 require(valid(/^\d+\.\d+\.\d+$/,exact),'PINNED_WRANGLER_MISSING');
 p.d1_databases[0].database_id=target.DB;p.d1_databases[0].database_name=target.databaseName;
 p.r2_buckets.find(x=>x.binding==='STAFF_DOCUMENTS').bucket_name=target.STAFF_DOCUMENTS;
 p.r2_buckets.push({binding:'MEMBER_MEDIA',bucket_name:target.MEMBER_MEDIA});p.vars.MEMBER_MEDIA_BUCKET_IDENTITY=target.MEMBER_MEDIA;p.vars.PINO_GREENFIELD_INGRESS_MODE="HOLD";
 const config=Buffer.from(JSON.stringify(c,null,2)+'\n');
 return {config,expectedWrangler:exact,sourceSha:e.sourceSha,sourceEvidenceHash:evidenceHash,baselineConfigDigest:e.baselineConfigDigest,bindingConfigDigest:hash(config),schemaDigest:e.schemaDigest,migrationCount:names.length,lockDigest:hash(lock),producer:e.producer};
}
function main(){
 const [repo,archive,out,evidenceFile]=process.argv.slice(2);
 require(repo&&archive&&out&&evidenceFile,'CLI_INPUT_INVALID');
 const root=resolve(archive),dest=resolve(out),e=JSON.parse(readFileSync(evidenceFile,'utf8').replace(/^\uFEFF/,''));
 require(valid(sha,e.sourceSha),'SOURCE_SHA_INVALID');
 require(!existsSync(dest)&&!existsSync(join(root,'wrangler.pap1017-dryrun.json')),'OUTPUT_ALREADY_EXISTS');
 require(!readdirSync(root).some(n=>/^(\.env|\.dev\.vars)(\.|$)/.test(n)&&!n.endsWith('.example')),'UNEXPECTED_ENV_FILE');
 const git=args=>execFileSync('git',['-C',resolve(repo),...args],{maxBuffer:32*1024*1024,stdio:['ignore','pipe','pipe']});
 const migrations=readdirSync(join(root,'migrations')).filter(n=>/^\d{4}_.+\.sql$/.test(n)).sort().map(name=>({name,bytes:readFileSync(join(root,'migrations',name))}));
 const prepared=prepareGreenfieldBundle({sourceEvidence:e,baselineConfig:readFileSync(join(root,'wrangler.jsonc')),migrations,lock:readFileSync(join(root,'package-lock.json')),gitLock:git(['show',e.sourceSha+':package-lock.json'])});
 require(git(['show',e.sourceSha+':wrangler.jsonc']).equals(readFileSync(join(root,'wrangler.jsonc'))),'ARCHIVE_CONFIG_DRIFT');
 const actual=JSON.parse(readFileSync(join(root,'node_modules/wrangler/package.json'),'utf8'));
 require(actual.version===prepared.expectedWrangler&&actual.bin?.wrangler==='./bin/wrangler.js','INSTALLED_WRANGLER_DRIFT');
 if(process.env.GITHUB_ACTIONS==='true')require(e.producer?.kind==='HOSTED_WORKFLOW_OBSERVATION'&&e.producer.runId===process.env.GITHUB_RUN_ID&&e.producer.attempt===process.env.GITHUB_RUN_ATTEMPT&&e.sourceSha===process.env.GITHUB_SHA&&git(['rev-parse','HEAD']).toString('utf8').trim()===e.sourceSha&&!git(['status','--porcelain']).length,'HOSTED_BUILD_CONTEXT_DRIFT');
 else require(e.producer?.kind==='LOCAL_READBACK','LOCAL_PRODUCER_DRIFT');
 mkdirSync(dest);const home=join(dest,'empty-home');mkdirSync(home);
 const cfg=join(root,'wrangler.pap1017-dryrun.json');writeFileSync(cfg,prepared.config,{flag:'wx'});
 const env={};for(const [k,v] of Object.entries(process.env))if(/^(path|pathext|systemroot|windir|comspec|temp|tmp|tmpdir|lang|lc_all)$/i.test(k))env[k]=v;
 Object.assign(env,{HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,XDG_CONFIG_HOME:home,XDG_CACHE_HOME:home,CI:'1',NO_COLOR:'1',WRANGLER_SEND_METRICS:'false'});
 const bundleDir=join(dest,'bundle');
 const output=execFileSync(process.execPath,[join(root,'node_modules/wrangler/bin/wrangler.js'),'deploy','--dry-run','--config',cfg,'--env','production','--outdir',bundleDir],{cwd:root,env,encoding:'utf8',timeout:120000,maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']});
 require(output.includes('--dry-run: exiting now.'),'DRY_RUN_TERMINAL_UNPROVEN');
 const files=readdirSync(bundleDir).sort();
 require(files.includes('index.js')&&files.includes('index.js.map')&&files.every(n=>['README.md','index.js','index.js.map'].includes(n)&&statSync(join(bundleDir,n)).isFile()),'UNEXPECTED_BUNDLE_OUTPUT');
 const outputs=files.map(name=>{const b=readFileSync(join(bundleDir,name));return {name,bytes:b.length,sha256:hash(b)};});
 const {config,...meta}=prepared;
 const receipt={kind:'PINO_GREENFIELD_BUNDLE_PREFLIGHT_V1',status:'DRY_RUN_ONLY',...meta,nodeVersion:process.version,wranglerVersion:actual.version,outputs,releaseAuthorized:false,deployable:false,providerEvidenceVerified:false,rollbackAuthorized:false};
 const record={...receipt,evidenceHash:hash(JSON.stringify(receipt))};
 writeFileSync(join(dest,'binding-config.json'),config,{flag:'wx'});
 writeFileSync(join(dest,'bundle-evidence.json'),JSON.stringify(record)+'\n',{flag:'wx'});
 process.stdout.write(JSON.stringify(record)+'\n');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){try{main();}catch(e){console.error('GREENFIELD_BUNDLE_PREFLIGHT: HOLD '+(/^[A-Z_]+$/.test(e?.message??'')?e.message:'ARCHIVE_BUILD_FAILED'));process.exitCode=1;}}
