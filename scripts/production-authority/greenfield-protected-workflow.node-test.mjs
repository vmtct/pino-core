import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {GREENFIELD_RELEASE_WORKFLOW as path,GREENFIELD_RELEASE_TITLE as title,GREENFIELD_BOOTSTRAP_TITLE as bootstrapTitle} from './greenfield-release-request.mjs';
const workflow=readFileSync(path,'utf8');
test('greenfield protected workflow has only the exact opened issue/main/actor first-attempt route',()=>{
 assert.match(workflow,/^on:\s*\n\s*issues:\s*\n\s*types: \[opened\]$/m);
 assert.doesNotMatch(workflow,/^\s+(workflow_dispatch|workflow_run|push|pull_request|schedule):/m);
 for(const gate of ["github.repository == 'vmtct/pino-core'","github.repository_id == '1332939115'","github.actor == 'vmtct'","github.event.sender.login == 'vmtct'","github.event.issue.user.login == 'vmtct'","(github.event.issue.title == '"+title+"' || github.event.issue.title == '"+bootstrapTitle+"') &&","github.ref == 'refs/heads/main'","github.run_attempt == 1"])assert.ok(workflow.includes(gate),gate);
 assert.match(workflow,/ref: \$\{\{ github\.sha \}\}/);
 assert.match(workflow,/persist-credentials: false/);
 assert.match(workflow,/cancel-in-progress: false/);
});
test('greenfield admission-only workflow has read permissions and no mutation or provider credential path',()=>{
 assert.match(workflow,/^permissions:\n  contents: read\n  actions: read\n  pull-requests: read\n  issues: read$/m);
 assert.doesNotMatch(workflow,/secrets\.|write-all|:\s*write\b|\bwrangler\b|\bcurl\b|\bgh (api|issue|workflow)\b|\bdeploy\b|\brollback\b/);
 assert.match(workflow,/node scripts\/production-authority\/greenfield-protected-admission-review\.mjs > "\$RUNNER_TEMP\/greenfield-protected-admission-review\.json"/);
 assert.match(workflow,/GH_TOKEN: \$\{\{ github\.token \}\}/);
 assert.match(workflow,/run: npm ci --ignore-scripts/);
 const review = workflow.indexOf('Review exact protected request');
 const rehearsal = workflow.indexOf('Rehearse private Center restart safety with local fixtures');
 const hold = workflow.indexOf('Hold without protected mutation operator');
 assert.ok(review >= 0 && review < rehearsal && rehearsal < hold);
 const step = workflow.slice(rehearsal, hold);
 for (const file of ['greenfield-private-center-s3-host.node-test.mjs','pap1017-greenfield-private-center-control.test.ts','pap1017-greenfield-private-center-attempt-store.test.ts','pap1017-greenfield-private-center-workflow.test.ts']) assert.ok(step.includes(file), file);
 assert.doesNotMatch(step,/if:|env:|environment:|secrets\.|GH_TOKEN/);
 assert.match(workflow,/Hold without protected mutation operator\n\s+if: always\(\)\n\s+shell: bash\n\s+run: \|\n\s+echo '[^']+'\n\s+exit 1\s*$/);
});
test('greenfield review receipts are separate from existing production recovery writer',()=>{
 assert.match(workflow,/name: greenfield-protected-admission-review-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
 const watchdog=readFileSync('.github/workflows/production-release-recovery-watchdog.yml','utf8');
 assert.match(watchdog,/workflows: \["Core Production Release"\]/);
 assert.doesNotMatch(watchdog,/Core Greenfield Production Release/);
});
