import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {admit} from './nightly-staging-admission.mjs';
const s={ref:'refs/heads/main',event:'schedule',runAttempt:1,cron:'0 14 * * *',now:new Date('2026-12-28T14:00:00Z')};
test('nightly admission; deny daytime, late schedule, workflow_run, push',()=>{
 assert.equal(admit(s),'nightly');
 for(const time of ['2026-12-28T03:00:00Z','2026-12-28T17:00:00Z','2026-12-28T13:59:59Z'])assert.throws(()=>admit({...s,now:new Date(time)}));
 assert.throws(()=>admit({...s,cron:'* * * * *'}));
 assert.throws(()=>admit({...s,event:'workflow_run'}));
 assert.throws(()=>admit({...s,event:'push'}));
 assert.throws(()=>admit({...s,runAttempt:2}));
});
test('manual requires original and triggering Founder, any hour',()=>{
 const m={...s,event:'workflow_dispatch',actor:'vmtct',triggeringActor:'vmtct',now:new Date('2026-12-28T02:00:00Z')};
 assert.equal(admit(m),'manual');
 for(const patch of [{actor:'bot'},{triggeringActor:'bot'},{ref:'refs/heads/feature'}])assert.throws(()=>admit({...m,...patch}));
});
test('official workflow only nightly + protected dispatch, admission before mutators',()=>{
 const y=readFileSync('.github/workflows/candidate-staging-deploy.yml','utf8');
 assert.ok(y.includes("cron: '0 14 * * *'"));
 assert.match(y,/workflow_dispatch:/);
 assert.doesNotMatch(y,/^  workflow_run:/m);
 assert.ok(y.includes("github.actor == 'vmtct'"));
 assert.ok(y.includes("github.triggering_actor == 'vmtct'"));
 assert.ok(y.indexOf('node scripts/nightly-staging-admission.mjs')<y.indexOf('npx wrangler deploy'));
 assert.ok(y.includes('cancel-in-progress: false'));
});
