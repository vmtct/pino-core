import test from 'node:test';
import assert from 'node:assert/strict';
import {parseReopenRequest,REOPEN_TITLE,REOPEN_CONFIRM} from './greenfield-reopen-admission.mjs';
import {parseHeldRecoveryRequest,RECOVERY_TITLE,verifyRecoveryControl} from './greenfield-held-recovery-admission.mjs';
const core='a'.repeat(40),control='b'.repeat(40),hex='c'.repeat(64);
const f={CONFIRM:'PROMOTE_EXISTING_GREENFIELD_HOLD_ONLY',CONTROL_SHA:control,CORE_SHA:core,RELEASE_ISSUE_NUMBER:'1',
 RELEASE_RUN_ID:'2',RELEASE_MANIFEST_SHA256:hex,ADMISSION_ARTIFACT_ID:'3',CUTOVER_ARTIFACT_ID:'4',CUTOVER_ARCHIVE_SHA256:hex,
 HELD_VERSION:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'};
const body=Object.entries(f).map(([k,v])=>k+': '+v).join('\n');

test('recovery request pins a distinct control commit and exact original archives',()=>{
 assert.deepEqual(parseHeldRecoveryRequest(RECOVERY_TITLE,body),f);
 for(const change of [body.replace(control,core),body.replace('CUTOVER_ARTIFACT_ID: 4','CUTOVER_ARTIFACT_ID: 3'),
  body.replace('PROMOTE_EXISTING_GREENFIELD_HOLD_ONLY','OPEN'),body+'\nHELD_VERSION: '+f.HELD_VERSION]){
  assert.throws(()=>parseHeldRecoveryRequest(RECOVERY_TITLE,change),/CUTOVER_RECOVERY_/);
 }
});

test('only delivery code can differ from the exact candidate runtime source',()=>{
 let changed='scripts/production-authority/greenfield-held-recovery-admission.mjs';
 let main=control;
 const settings={coreSha:core,controlSha:control,api:()=>({object:{sha:main}}),git:([cmd])=>Buffer.from({
  'rev-parse':control+'\n',status:'','merge-base':core+'\n',diff:changed+'\0',
 }[cmd])};
 assert.doesNotThrow(()=>verifyRecoveryControl(settings));
 changed='src/index.ts';
 assert.throws(()=>verifyRecoveryControl(settings),/CONTROL_RUNTIME_DRIFT/);
 main=core;
 assert.throws(()=>verifyRecoveryControl(settings),/CONTROL_SOURCE_DRIFT/);
});

test('separate OPEN request must identify the exact recovery run and current control commit together',()=>{
 const open={CONFIRM:REOPEN_CONFIRM,CORE_SHA:core,RELEASE_ISSUE_NUMBER:'1',RELEASE_RUN_ID:'2',RELEASE_BODY_SHA256:hex,
  RELEASE_MANIFEST_SHA256:hex,HELD_ARTIFACT_ID:'5',HELD_ARCHIVE_SHA256:hex,HELD_VERSION:f.HELD_VERSION,
  HELD_DEPLOYMENT:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',OPEN_CONFIG_SHA256:hex,CONTROL_SHA:control,
  RECOVERY_ISSUE_NUMBER:'6',RECOVERY_RUN_ID:'7'};
 const stringify=fields=>Object.entries(fields).map(([k,v])=>k+': '+v).join('\n');
 assert.deepEqual(parseReopenRequest(REOPEN_TITLE,stringify(open)).fields,open);
 assert.throws(()=>parseReopenRequest(REOPEN_TITLE,stringify({...open,RECOVERY_RUN_ID:'2'})),/REOPEN_REQUEST_ID_ALIAS/);
 const {CONTROL_SHA,...missing}=open;
 assert.throws(()=>parseReopenRequest(REOPEN_TITLE,stringify(missing)),/REOPEN_REQUEST_FIELD_SET/);
});


test('failed recovery reconciliation explicitly pins historical and new control sources',()=>{
 const open={CONFIRM:REOPEN_CONFIRM,CORE_SHA:core,RELEASE_ISSUE_NUMBER:'1',RELEASE_RUN_ID:'2',RELEASE_BODY_SHA256:hex,
  RELEASE_MANIFEST_SHA256:hex,HELD_ARTIFACT_ID:'5',HELD_ARCHIVE_SHA256:hex,HELD_VERSION:f.HELD_VERSION,
  HELD_DEPLOYMENT:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',OPEN_CONFIG_SHA256:hex,CONTROL_SHA:'d'.repeat(40),
  RECOVERY_ISSUE_NUMBER:'6',RECOVERY_RUN_ID:'7',RECOVERY_CONTROL_SHA:control};
 const stringify=fields=>Object.entries(fields).map(([k,v])=>k+': '+v).join('\n');
 assert.deepEqual(parseReopenRequest(REOPEN_TITLE,stringify(open)).fields,open);
 for(const alias of [core,open.CONTROL_SHA])assert.throws(()=>parseReopenRequest(REOPEN_TITLE,stringify({...open,RECOVERY_CONTROL_SHA:alias})),/REOPEN_REQUEST_ID_ALIAS/);
});
