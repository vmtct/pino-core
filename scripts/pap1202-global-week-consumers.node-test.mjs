import {readFileSync} from 'node:fs';
import {test} from 'node:test';import assert from 'node:assert/strict';
test('PAP-1202 all four real consumer services embed the canonical fence inside protected SQL',()=>{
 for(const name of ['workforce-week-control-service','shift-operations-service','operational-shift-planning-service','unscheduled-checkin-exception-service']){
  const source=readFileSync(new URL('../src/modules/workforce/application/'+name+'.ts',import.meta.url),'utf8');
  assert.doesNotMatch(source,/workforce_global_week_controls/);assert.match(source,/operating-cycle\/application\/global-week-registration-contract/);
  assert.match(source,/\$\{GLOBAL_WEEK_REGISTRATION_(?:CONTROL_)?OPEN_SQL\}/);
 }
});
