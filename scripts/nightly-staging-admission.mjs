import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
// ICT is UTC+7, no DST. The daily release freeze is [17:00, 21:00).
export function isBlackout(now) {
  assert.ok(now instanceof Date && Number.isFinite(+now),'HOLD: invalid clock');
  const hour=now.getUTCHours();
  return hour>=10 && hour<14;
}
export function admit({event,actor,triggeringActor,ref,cron,runAttempt,now=new Date()}) {
  assert.equal(ref,'refs/heads/main','HOLD: main only');
  if(event==='workflow_dispatch'){
    assert.equal(actor,'vmtct','HOLD: Founder manual only');
    assert.equal(triggeringActor,'vmtct','HOLD: Founder rerun only');
    return 'manual';
  }
  assert.ok(!isBlackout(now),'HOLD: automatic CD paused 17:00-21:00 ICT');
  assert.equal(String(runAttempt),'1','HOLD: automatic reruns are not permitted');
  if(event==='workflow_run')return 'main-ci';
  assert.equal(event,'schedule','HOLD: unsupported CD event');
  assert.equal(cron,'0 14 * * *','HOLD: nightly catch-up cron only');
  assert.ok(now.getUTCHours()>=14 && now.getUTCHours()<17,'HOLD: delayed catch-up outside 21:00-24:00 ICT');
  return 'catch-up';
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const e=process.env;
  console.log('CD admission '+admit({event:e.GITHUB_EVENT_NAME,actor:e.GITHUB_ACTOR,triggeringActor:e.TRIGGERING_ACTOR,ref:e.GITHUB_REF,cron:e.SCHEDULE_CRON,runAttempt:e.GITHUB_RUN_ATTEMPT}));
}
