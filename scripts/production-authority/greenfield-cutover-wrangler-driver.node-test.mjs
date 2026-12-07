import test from 'node:test';
import assert from 'node:assert/strict';
import {requireProtectedUploadContext,makeProtectedWranglerUploadDriver} from './greenfield-cutover-wrangler-driver.mjs';
import {GREENFIELD_RELEASE_WORKFLOW} from './greenfield-release-request.mjs';
const sha='a'.repeat(40),digest='b'.repeat(64);
const env={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'vmtct/pino-core',GITHUB_REPOSITORY_ID:'1332939115',GITHUB_ACTOR:'vmtct',GITHUB_ACTOR_ID:'56582243',GITHUB_REF:'refs/heads/main',GITHUB_EVENT_NAME:'issues',GITHUB_WORKFLOW_REF:'vmtct/pino-core/'+GREENFIELD_RELEASE_WORKFLOW+'@refs/heads/main',GITHUB_JOB:'protected-cutover',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:sha,GITHUB_WORKFLOW_SHA:sha,GITHUB_RUN_ID:'123',RUNNER_TEMP:process.cwd(),GITHUB_WORKSPACE:process.cwd()};
const admission={status:'REVIEW_PROTECTED_CONTEXT_AND_ARTIFACTS_ONLY',releaseAuthorized:false,deployable:false,request:{fields:{CORE_SHA:sha,RELEASE_MANIFEST_SHA256:digest},runId:'123',issueNumber:7,authorizationBodySha256:digest},manifest:{status:'REVIEW_IMMUTABLE_RELEASE_PLAN_ONLY',manifestSha256:digest,manifest:{mode:'GREENFIELD_CLEAN_CUTOVER'}}};
test('driver is restricted to exact first-attempt registered protected job, no local credential use',()=>{
 assert.deepEqual(requireProtectedUploadContext(env,admission),{coreSha:sha,manifestSha256:digest,runId:123,issueNumber:7,authorizationBodySha256:digest});
 for(const change of [{GITHUB_ACTIONS:'false'},{GITHUB_JOB:'candidate-bootstrap'},{GITHUB_RUN_ATTEMPT:'2'},{GITHUB_ACTOR_ID:'1'},{GITHUB_SHA:'c'.repeat(40)},{GITHUB_RUN_ID:'456'}])assert.throws(()=>requireProtectedUploadContext({...env,...change},admission),/UPLOAD_PROTECTED_CONTEXT_REQUIRED/);
 assert.throws(()=>makeProtectedWranglerUploadDriver({env:{...env,GITHUB_ACTIONS:'false'},admission}),/UPLOAD_PROTECTED_CONTEXT_REQUIRED/);
 assert.throws(()=>makeProtectedWranglerUploadDriver({env,admission}),/UPLOAD_CREDENTIAL_INVALID/);
});
