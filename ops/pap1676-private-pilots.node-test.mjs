import test from 'node:test';
import assert from 'node:assert/strict';
import {editorTarget} from '../src/transport/mission-lesson-pilots.ts';

test('private editor isolates pilot roots, QA center and legacy mapping',()=>{
 const config={center:'01a2724a-8c36-7c8f-ad95-d9e3521fff6d',mission:'01a27008-94ea-760b-a781-02caee54fc9c',root:'original'};
 const path=id=>'/learning/missions/'+id+'/lesson-source';
 const fixed='01a29290-ac79-7b5c-8515-b03336b59b57';
 const elective='01a29290-aa48-7f99-8880-5fec047644df';
 assert.deepEqual(editorTarget(config,path(fixed)),{mission:fixed,root:'43b8156e-326f-8170-81e8-dc25b5541223'});
 assert.deepEqual(editorTarget(config,path(elective)),{mission:elective,root:'43b8156e-326f-8186-bf44-fbfef3f75f11'});
 assert.equal(editorTarget(config,path(config.mission)).root,config.root);
 assert.equal(editorTarget({...config,center:config.mission},path(fixed)),null);
 for(const invalid of [path(elective)+'/',path(fixed)+'\\n',path(fixed.slice(0,-1)+'0')])
  assert.equal(editorTarget(config,invalid),null);
});
