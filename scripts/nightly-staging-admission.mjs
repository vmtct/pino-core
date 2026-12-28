import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
export function admit({event,actor,triggeringActor,ref,cron,runAttempt,now=new Date()}) {
  assert.equal(ref,'refs/heads/main','HOLD: main only');
  if(event==='workflow_dispatch'){
    assert.equal(actor,'vmtct','HOLD: Founder manual only');
    assert.equal(triggeringActor,'vmtct','HOLD: Founder rerun only');
    return 'manual';
  }
  assert.equal(event,'schedule','HOLD: no per-merge CD');
  assert.equal(String(runAttempt),'1','HOLD: no automatic schedule reruns');
  assert.equal(cron,'0 14 * * *','HOLD: nightly cron only');
  assert.ok(now instanceof Date && Number.isFinite(+now) && now.getUTCHours()>=14 && now.getUTCHours()<17,'HOLD: outside 21:00-24:00 ICT');
  return 'nightly';
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const e=process.env;
  console.log('CD admission '+admit({event:e.GITHUB_EVENT_NAME,actor:e.GITHUB_ACTOR,triggeringActor:e.TRIGGERING_ACTOR,ref:e.GITHUB_REF,cron:e.SCHEDULE_CRON,runAttempt:e.GITHUB_RUN_ATTEMPT}));
}
