import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {admit,isBlackout} from './nightly-staging-admission.mjs';
const s={ref:'refs/heads/main',event:'schedule',runAttempt:1,cron:'0 14 * * *',now:new Date('2026-12-28T14:00:00Z')};
test('ICT blackout exact boundaries, no DST or midnight rollover regression',()=>{
 for(const [time,blocked] of [['09:59:59',false],['10:00:00',true],['13:59:59',true],['14:00:00',false],['23:59:59',false],['00:00:00',false]]){
  assert.equal(isBlackout(new Date('2026-12-28T'+time+'Z')),blocked,time);
 }
});
test('scheduled catch-up and stale schedule hold',()=>{
 assert.equal(admit(s),'catch-up');
 assert.throws(()=>admit({...s,now:new Date('2026-12-28T11:00:00Z')}));
 assert.throws(()=>admit({...s,now:new Date('2026-12-28T17:00:00Z')}));
 assert.throws(()=>admit({...s,cron:'* * * * *'}));
 assert.throws(()=>admit({...s,runAttempt:2}));
 assert.throws(()=>admit({...s,event:'push'}));
});
test('ordinary automatic main CI resumes outside blackout',()=>{
 const p={...s,event:'workflow_run'};
 for(const time of ['00:00:00','09:59:59','14:00:00','23:59:59'])assert.equal(admit({...p,now:new Date('2026-12-28T'+time+'Z')}),'main-ci');
 for(const time of ['10:00:00','13:59:59'])assert.throws(()=>admit({...p,now:new Date('2026-12-28T'+time+'Z')}));
});
test('manual requires original and triggering Founder, even inside blackout',()=>{
 const m={...s,event:'workflow_dispatch',actor:'vmtct',triggeringActor:'vmtct',now:new Date('2026-12-28T11:00:00Z')};
 assert.equal(admit(m),'manual');
 for(const patch of [{actor:'bot'},{triggeringActor:'bot'},{ref:'refs/heads/feature'}])assert.throws(()=>admit({...m,...patch}));
});
test('workflow trigger and timing guard before first mutation',()=>{
 const y=readFileSync('.github/workflows/candidate-staging-deploy.yml','utf8');
 assert.ok(y.includes("cron: '0 14 * * *'"));
 assert.match(y,/workflow_dispatch:/);
 assert.match(y,/^  workflow_run:/m);
 assert.ok(y.includes("github.event.workflow_run.conclusion == 'success'"));
 assert.ok(y.includes("github.event.workflow_run.event == 'push'"));
 for(const hour of [10,11,12,13])assert.ok(y.includes("'T"+hour+":'"));
 assert.ok(y.includes("github.actor == 'vmtct'"));
 assert.ok(y.includes("github.triggering_actor == 'vmtct'"));
 const checks=[...y.matchAll(/node scripts\/nightly-staging-admission\.mjs/g)].map(m=>m.index);
 assert.ok(checks.length>=2 && checks[1]<y.indexOf('npx wrangler deploy'));
 assert.ok(y.includes('cancel-in-progress: false'));
});
