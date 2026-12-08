// PAP-2606 local integration probe, no live credentials or remote bindings.
// Transport-only proof: real source handlers + real Core RPC, not a bundled
// Next.js candidate, not provider authority, not a production QA receipt.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import esbuild from 'esbuild';
import mf from 'miniflare';
import {CONFIG_SHA,prepareCandidateConfig} from '../../scripts/team-wave-candidate-preflight.mjs';
const root=process.cwd(),core=resolve(process.argv[2]),out=resolve(process.argv[3]);
const coreSha='63eaab0c0c613908047c197d00ff9e6414d5ce5b',coreTree='ad34efc0cb1f1edd79b4416fabfffb9bbd65814a';
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8'}).trim();
for(const k of Object.keys(process.env))if(/^(CF_|CLOUDFLARE_|GH_TOKEN$|GITHUB_TOKEN$|PINO_.*(SECRET|TOKEN|KEY|PASSWORD|PEPPER)$|STAFF_PASSWORD_PEPPER$)/i.test(k))delete process.env[k];
assert.equal(git(core,'rev-parse','HEAD'),coreSha);assert.equal(git(core,'rev-parse','HEAD^{tree}'),coreTree);assert.equal(git(core,'status','--porcelain'),'');
assert.equal(git(root,'status','--porcelain'),'');
for(const dir of [root,core]){const rel=relative(dir,out);assert.ok(rel.startsWith('..')||isAbsolute(rel),'evidence outside source');}
mkdirSync(out,{recursive:false});
const source=git(root,'rev-parse','HEAD'),tree=git(root,'rev-parse','HEAD^{tree}');
prepareCandidateConfig(readFileSync(join(root,'wrangler.jsonc'),'utf8'));
const fixture=readFileSync(new URL('./team-wave-core-fixture.txt',import.meta.url),'utf8');
const team="import {handleBoContextRequest} from './lib/bo-context-handler';\nimport {handleBoWorkforcePlanningRequest} from './lib/bo-workforce-planning-handler';\nimport {decideHostBoundary} from './lib/host-boundary';\nimport {handleHoProductionWorkerRequest} from './lib/ho-production-worker-routing';\nexport default {fetch(request,env){\n const url=new URL(request.url),path=url.pathname;\n const application=()=>{if(decideHostBoundary(url.hostname,path,request.method).action!=='next')return new Response(null,{status:404});\n if(path==='/api/bo/context')return handleBoContextRequest(request,env);\n if(path.startsWith('/api/bo/workforce/planning/'))return handleBoWorkforcePlanningRequest(request,env,path.slice('/api/bo/'.length));\n return new Response(null,{status:404});};\n return handleHoProductionWorkerRequest(request,env,application,application);\n}};";
const build=async(contents,resolveDir,label)=>{
 const result=await esbuild.build({stdin:{contents,resolveDir,sourcefile:label+'.ts',loader:'ts'},bundle:true,write:false,format:'esm',platform:'node',target:'es2022',external:['cloudflare:*','workerd:*'],logLevel:'error'});
 return result.outputFiles[0].text;
};
import {createHash} from 'node:crypto';
import {verifyUploadPackage} from '../../scripts/team-wave-upload-package.mjs';
import {assertLocalProof} from '../../scripts/team-wave-receipt-guard.mjs';
const packageEvidence=resolve(process.argv[4]);
const pkg=join(packageEvidence,'upload-package');
const packageReceipt=JSON.parse(readFileSync(join(packageEvidence,'upload-package-proof.json'),'utf8'));
const local=JSON.parse(readFileSync(join(packageEvidence,'receipt.json'),'utf8'));
const manifest=JSON.parse(readFileSync(join(packageEvidence,'bundle-manifest.json'),'utf8'));
assert.equal(source,'f8165c268f55d5133c0013d65e71f3db36f6f760');
assert.equal(tree,'4a136a011310040f1a3ae8c4a61d2dc68fe4e214');
assert.equal(packageReceipt.source,source);assert.equal(packageReceipt.tree,tree);
assert.equal(packageReceipt.status,'LOCAL_PACKAGE_BYTES_PASS');
assert.equal(packageReceipt.localDryRunManifestSha256,assertLocalProof(local,manifest,source,tree));
assert.equal(verifyUploadPackage(pkg,packageReceipt.package),packageReceipt.package.packageManifestSha256);
const teamCode=readFileSync(join(pkg,'worker.ho-production.js'),'utf8');
const config=JSON.parse(readFileSync(join(pkg,'wrangler.candidate.json'),'utf8'));
const assetFiles=new Map(packageReceipt.package.files.filter(f=>f.path.startsWith('assets/')).map(f=>['/'+f.path.slice(7),f]));
const mime={'.js':'text/javascript','.css':'text/css','.json':'application/json','.html':'text/html','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.woff':'font/woff','.jpg':'image/jpeg','.webp':'image/webp'};
let nonGetAssetResponse=405;
let assignmentAssetCalls=0;
const assetFetch=async request=>{
 const method=request.method.toUpperCase();
 if(method!=='GET'&&method!=='HEAD'){
  if(method==='POST'&&new URL(request.url).pathname==='/api/bo/workforce/planning/assignment'){
   assignmentAssetCalls++;
   if(nonGetAssetResponse===404)assert.ok(!assetFiles.has(new URL(request.url).pathname),'write path unexpectedly packaged as asset');
   return new Response(null,{status:nonGetAssetResponse,headers:{'x-local-asset-model':String(nonGetAssetResponse)}});
  }
  return new Response(null,{status:405});
 }
 const p=new URL(request.url).pathname;
 const f=assetFiles.get(p);
 if(!f)return new Response(null,{status:404});
 const bytes=readFileSync(join(pkg,f.path));
 assert.equal(createHash('sha256').update(bytes).digest('hex'),f.sha256,'asset bytes drift');
 const ext=p.slice(p.lastIndexOf('.'));
 return new Response(method==='HEAD'?null:bytes,{headers:{'content-type':mime[ext]??'application/octet-stream','content-length':String(bytes.length)}});
};
const coreCode=await build(fixture,core,'core-fixture');
const poolDir=join(core,'node_modules/@cloudflare/vitest-pool-workers');
const poolEntry=JSON.parse(readFileSync(join(poolDir,'package.json'),'utf8')).exports['.'].import;
assert.equal(poolEntry,'./dist/pool/index.mjs','locked ESM export drift');
const {readD1Migrations}=await import(pathToFileURL(join(poolDir,poolEntry)).href);
const migrations=await readD1Migrations(join(core,'migrations'));
const {Miniflare,convertV4MiniflareOptions}=mf,nonce=randomUUID();
const opts={modules:true,compatibilityFlags:['nodejs_compat'],outboundService:'deny-network'};
/* Miniflare getWorker().fetch() replaces Host with its loopback listener,
 * even if the caller supplies a Host header. Model the real edge Host on a
 * local-only service binding hop, and independently verify the bridge.
 * Never apply this adapter to production runtime or an uploaded package. */
const bridgeScript='export default {fetch(r,e){const u=new URL(r.url);if(u.protocol!=="https:"||!["bo.pinohouse.art","tos.pinohouse.art","ho.pinohouse.art","join.pinohouse.art"].includes(u.hostname)||u.port)return new Response(null,{status:400});const h=new Headers(r.headers);h.set("host",u.host);h.delete("x-forwarded-host");return e.TARGET.fetch(new Request(r,{headers:h}));}}';
const runtime=new Miniflare(convertV4MiniflareOptions({host:'127.0.0.1',port:0,workers:[
 {...opts,name:'core-fixture',script:coreCode,compatibilityDate:'2026-08-13',d1Databases:{DB:'team-wave-disposable-local'},r2Buckets:['MEMBER_MEDIA','STAFF_DOCUMENTS','MEDIA'],bindings:{APP_ENV:'production',MEMBER_MEDIA_BUCKET_IDENTITY:'pino-member-media-cutover-pap1017',PINO_GREENFIELD_INGRESS_MODE:'OPEN',REHEARSAL_ONLY:'local-synthetic',RUN_NONCE:nonce,STAFF_PASSWORD_PEPPER:randomUUID()+randomUUID()}},
 {...opts,name:'team-fixture',script:teamCode,compatibilityDate:'2026-08-11',bindings:config.vars,serviceBindings:{ASSETS:assetFetch,PINO_STAFF_PASSWORD_CORE:{name:'core-fixture',entrypoint:'StaffPasswordControlPlane'},PINO_BO_CORE:{name:'core-fixture',entrypoint:'BoAccessControlPlane'},PINO_WORKFORCE_CORE:{name:'core-fixture',entrypoint:'WorkforceControlPlane'}}},
 {...opts,name:'host-bridge',compatibilityDate:'2026-08-11',script:bridgeScript,serviceBindings:{TARGET:'team-fixture'}},
 {...opts,name:'host-echo-bridge',compatibilityDate:'2026-08-11',script:bridgeScript,serviceBindings:{TARGET:'host-echo'}},
 {...opts,name:'host-echo',compatibilityDate:'2026-08-11',script:'export default {fetch(r){return Response.json({url:r.url,host:r.headers.get("host")})}}'},
 {...opts,name:'deny-network',outboundService:undefined,script:'export default {fetch(){return new Response(null,{status:502})}}'}
]}));
const checks={};
try{
 const db=await runtime.getD1Database('DB','core-fixture');
 for(const m of migrations){if(m.queries.length)await db.batch(m.queries.map(q=>db.prepare(q)));}
 console.log('LOCAL_D1_MIGRATIONS_PASS '+migrations.length);
 const cw=await runtime.getWorker('core-fixture'),tw=await runtime.getWorker('host-bridge'),echo=await runtime.getWorker('host-echo-bridge');
 for(const host of ['bo.pinohouse.art','tos.pinohouse.art','ho.pinohouse.art','join.pinohouse.art']){
  const url='https://'+host+'/api/bo/context';
  const response=await echo.fetch(url);
  assert.equal(response.status,200,'edge host bridge');
  assert.deepEqual(await response.json(),{url,host},'edge host bridge mismatch');
 }
 checks.edgeHostBridge='PASS';console.log('edgeHostBridge PASS');
 const seed=await cw.fetch('http://127.0.0.1/seed',{method:'POST',headers:{'x-rehearsal-nonce':nonce}});
 assert.equal(seed.status,200,'fixture provisioning');const f=await seed.json();
 assert.ok(f.founder&&f.manager&&f.staff&&f.center&&f.foreign&&f.week);
 const call=async(path,token,host='bo.pinohouse.art',init={})=>tw.fetch('https://'+host+path,{...init,redirect:'manual',headers:{...(token?{cookie:'pino_staff_password_session='+token}:{}),...(init.headers??{})}});
 const context='/api/bo/context',base='/api/bo/workforce/planning/',weekly=base+'weekly?centerId='+f.center+'&termWeekId='+f.week;
 async function status(label,resp,expected){assert.equal(resp.status,expected,label);checks[label]='PASS';console.log(label+' PASS');}
 await status('founderContext',await call(context,f.founder),200);
 await status('managerSelectedCenter',await call(context+'?centerId='+f.center,f.manager),200);
 await status('managerForeignCenterDenied',await call(context+'?centerId='+f.foreign,f.manager),403);
 await status('anonymousDenied',await call(weekly),401);
 await status('staffContextDenied',await call(context,f.staff),403);
 await status('staffWeeklyDenied',await call(weekly,f.staff),403);
 await status('founderWeekly',await call(weekly,f.founder),200);
 await status('managerWeekly',await call(weekly,f.manager),200);
 await status('managerForeignWeeklyDenied',await call(base+'weekly?centerId='+f.foreign+'&termWeekId='+f.week,f.manager),403);
 const b=await call(base+'bootstrap',f.manager);assert.equal(b.status,200);const body=await b.json();assert.deepEqual(body.data.centers.map(c=>c.id),[f.center]);checks.managerBootstrapScoped='PASS';
 await status('managerGlobalWeeks',await call(base+'global-weeks?centerId='+f.center,f.manager),200);
 await status('managerForeignGlobalWeeksDenied',await call(base+'global-weeks?centerId='+f.foreign,f.manager),403);
 await status('hoDenied',await call(context,f.founder,'ho.pinohouse.art'),404);
 await status('tosCrossHostDenied',await call(weekly,f.manager,'tos.pinohouse.art'),404);
 // Exercise both canonical asset-first branches using the same immutable Worker.
 // The emulated 405 is NOT evidence of ACL denial; a 404 asset miss must
 // reach the real BFF + Core and independently prove a 403 on valid IDs.
 const write=()=>call(base+'assignment',f.manager,'bo.pinohouse.art',{method:'POST',headers:{'content-type':'application/json','idempotency-key':randomUUID()},body:JSON.stringify({centerId:f.center,termWeekId:f.week,staffMemberId:f.staffId,shiftTemplateId:f.template,workDate:'2037-10-06'})});
 const preserved=await write();
 await status('asset405Preserved',preserved,405);
 assert.equal(preserved.headers.get('x-local-asset-model'),'405');
 assert.equal(assignmentAssetCalls,1);
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM workforce_shift_assignments').first('n'),0,'asset method response mutated fixture');
 nonGetAssetResponse=404;
 const denied=await write();
 await status('managerWriteDenied',denied,403);
 assert.equal(assignmentAssetCalls,2);
 assert.equal(denied.headers.get('x-local-asset-model'),null,'403 must come from application not asset emulator');
 nonGetAssetResponse=405;
 assert.equal(await db.prepare('SELECT COUNT(*) n FROM workforce_shift_assignments').first('n'),0,'unauthorized write changed fixture');checks.noAssignmentWrite='PASS';
 assert.equal(git(core,'status','--porcelain'),'');assert.equal(git(root,'status','--porcelain'),'');
 for(const route of ['/bo/workforce-availability','/bo/workforce-assignments']){
  const suffix=route.endsWith('availability')?'Availability':'Assignments';
  const selected=route+'?centerId='+f.center;
  for(const role of ['founder','manager']){
   const page=await call(selected,f[role]);
   await status(role+suffix+'SSR',page,200);
   assert.match(page.headers.get('content-type')??'',/text\/html/);
   const html=await page.text();
   assert.ok(html.length>1000&&!/NEXT_HTTP_ERROR_FALLBACK;403|NEXT_REDIRECT;[^"]*staff-login/.test(html),role+suffix+' SSR unauthorized fallback');
  }
  const anonymous=await call(selected);
  await status('anonymous'+suffix+'Redirect',anonymous,307);
  assert.equal(new URL(anonymous.headers.get('location'),'https://bo.pinohouse.art').pathname,'/staff-login');
  await status('ho'+suffix+'Denied',await call(selected,f.founder,'ho.pinohouse.art'),404);
 }
 const provenance=await call('/pap659-build-provenance.json');
 await status('packageAsset',provenance,200);
 assert.equal(createHash('sha256').update(Buffer.from(await provenance.arrayBuffer())).digest('hex'),assetFiles.get('/pap659-build-provenance.json').sha256);
 assert.equal(verifyUploadPackage(pkg,packageReceipt.package),packageReceipt.package.packageManifestSha256);
 const receipt={kind:'TEAM_WAVE_LOCAL_EXACT_BUNDLE_REHEARSAL',status:'LOCAL_EXACT_BUNDLE_PASS',workerSha256:packageReceipt.package.workerSha256,packageManifestSha256:packageReceipt.package.packageManifestSha256,localDryRunManifestSha256:packageReceipt.localDryRunManifestSha256,source,tree,coreSource:coreSha,coreTree,configSha256:CONFIG_SHA,checks,syntheticD1:true,actualCandidateBundle:true,assetProviderSemanticsVerified:false,providerBindingProof:false,browserVisualAcceptance:false,providerMutation:false,releaseAuthorized:false};
 writeFileSync(join(out,'receipt.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
 console.log(JSON.stringify(receipt));
}finally{await runtime.dispose();}
