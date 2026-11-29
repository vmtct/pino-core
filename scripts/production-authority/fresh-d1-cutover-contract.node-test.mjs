import test from 'node:test';
import assert from 'node:assert/strict';
import {checkFreshD1Cutover} from './fresh-d1-cutover-contract.mjs';
const u=n=>String(n).repeat(8)+'-'+String(n).repeat(4)+'-'+String(n).repeat(4)+'-'+String(n).repeat(4)+'-'+String(n).repeat(12);
const names=['schema','loginContinuity','negativeAcl','otp','recovery','bindingPerimeter'];
const p={mode:'FRESH_D1_PREFLIGHT',coreSha:'a'.repeat(40),schemaDigest:'b'.repeat(64),oldDb:u(1),candidateDb:u(2),stagingDb:u(3),oldVersion:u(4),oldDeployment:u(5),memberMedia:'member-prod',stagingMemberMedia:'member-staging',legacyMedia:'legacy-prod',staffDocuments:'staff-prod',migrationCount:211,evidenceHashes:Object.fromEntries(names.map(n=>[n,'c'.repeat(64)]))};
const o={mode:p.mode,coreSha:p.coreSha,currentMain:p.coreSha,schemaDigest:p.schemaDigest,liveDb:p.oldDb,candidateDb:p.candidateDb,stagingDb:p.stagingDb,registryTarget:p.candidateDb,activeVersion:p.oldVersion,activeDeployment:p.oldDeployment,activeTraffic:100,memberMedia:p.memberMedia,memberMediaPublic:false,memberMediaCustomDomains:0,uploadBindings:{DB:p.candidateDb,MEMBER_MEDIA:p.memberMedia,MEDIA:p.legacyMedia,STAFF_DOCUMENTS:p.staffDocuments},uploadVersion:u(6),uploadTraffic:0,workersDev:false,previewUrls:false,coreCustomDomains:0,migrationCount:211,foreignKeyViolations:0,evidence:Object.fromEntries(names.map(n=>[n,{hash:p.evidenceHashes[n],coreSha:p.coreSha,candidateDb:p.candidateDb,status:'PASS'}]))};
test('consistent fixture is not release authority',()=>assert.deepEqual(checkFreshD1Cutover(p,o),{status:'PASS_PREFLIGHT_CONSISTENCY_ONLY',reasons:[],releaseAuthorized:false}));
for (const [label,patch,reason] of [
['wrong mode',{mode:'NORMAL'},'MODE_MISMATCH'],
['stale main',{currentMain:'d'.repeat(40)},'SOURCE_DRIFT'],
['wrong migration digest',{schemaDigest:'d'.repeat(64)},'SCHEMA_DRIFT'],
['wrong DB readback',{candidateDb:p.oldDb},'DATABASE_READBACK_MISMATCH'],
['registry writes legacy',{registryTarget:p.oldDb},'REGISTRY_TARGET_MISMATCH'],
['baseline version moved',{activeVersion:u(7)},'BASELINE_DRIFT'],
['baseline deployment moved',{activeDeployment:u(7)},'BASELINE_DRIFT'],
['split traffic',{activeTraffic:50},'BASELINE_DRIFT'],
['missing media',{uploadBindings:{...o.uploadBindings,MEMBER_MEDIA:undefined}},'UPLOAD_BINDING_MISMATCH'],
['upload old DB',{uploadBindings:{...o.uploadBindings,DB:p.oldDb}},'UPLOAD_BINDING_MISMATCH'],
['upload replaced legacy media',{uploadBindings:{...o.uploadBindings,MEDIA:'other'}},'UPLOAD_BINDING_MISMATCH'],
['upload already serving',{uploadTraffic:100},'UPLOAD_NOT_ISOLATED'],
['same version',{uploadVersion:p.oldVersion},'UPLOAD_NOT_ISOLATED'],
['public bucket',{memberMediaPublic:true},'MEMBER_MEDIA_READBACK_MISMATCH'],
['custom media domain',{memberMediaCustomDomains:1},'MEMBER_MEDIA_READBACK_MISMATCH'],
['preview exposed',{previewUrls:true},'PERIMETER_DRIFT'],
['wrong ledger count',{migrationCount:210},'SCHEMA_INTEGRITY'],
['FK issue',{foreignKeyViolations:1},'SCHEMA_INTEGRITY'],
['missing FK',{foreignKeyViolations:undefined},'SCHEMA_INTEGRITY'],
['login NOT_RUN',{evidence:{...o.evidence,loginContinuity:{...o.evidence.loginContinuity,status:'NOT_RUN'}}},'EVIDENCE_MISSING_OR_STALE:loginContinuity'],
['OTP stale',{evidence:{...o.evidence,otp:{...o.evidence.otp,coreSha:'d'.repeat(40)}}},'EVIDENCE_MISSING_OR_STALE:otp'],
['missing recovery',{evidence:{...o.evidence,recovery:undefined}},'EVIDENCE_MISSING_OR_STALE:recovery'],
['wrong proof hash',{evidence:{...o.evidence,schema:{...o.evidence.schema,hash:'d'.repeat(64)}}},'EVIDENCE_MISSING_OR_STALE:schema']
]) test(label,()=>{const r=checkFreshD1Cutover(p,{...o,...patch});assert.equal(r.status,'FAIL');assert.ok(r.reasons.includes(reason));assert.equal(r.releaseAuthorized,false)});
test('reject candidate alias of live or staging',()=>{for(const candidateDb of [p.oldDb,p.stagingDb])assert.ok(checkFreshD1Cutover({...p,candidateDb},o).reasons.includes('DATABASE_ISOLATION'))});
test('reject public/staging bucket alias',()=>assert.ok(checkFreshD1Cutover({...p,memberMedia:p.stagingMemberMedia},o).reasons.includes('BUCKET_ISOLATION')));
test('malformed inputs never authorize',()=>assert.deepEqual(checkFreshD1Cutover(null,null),{status:'FAIL',reasons:['INVALID_INPUT'],releaseAuthorized:false}));
