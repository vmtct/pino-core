import test from "node:test";
import assert from "node:assert/strict";
import {uploadedVersion, deploymentState, versionState, waitForTarget} from "./core-staging-deployment-attestation.mjs";
const previous="11111111-1111-4111-8111-111111111111", target="22222222-2222-4222-8222-222222222222", other="33333333-3333-4333-8333-333333333333";
const message="staging sha="+"a".repeat(40)+" run=123", tag="staging-"+"a".repeat(12);
const d=(id,msg=message,percentage=100)=>({success:true,result:{deployments:[{versions:[{version_id:id,percentage}],annotations:{"workers/message":msg}}]}});
const v=(id=target,msg=message,t=tag)=>({success:true,result:{id,annotations:{"workers/message":msg,"workers/tag":t}}});
test("PAP2209 uploaded version must be unique, valid and new",()=>{
  assert.equal(uploadedVersion("uploaded\nCurrent Version ID: "+target+"\n",previous),target);
  for(const log of ["", "Current Version ID: "+previous, "Current Version ID: "+target+"\nCurrent Version ID: "+other]) assert.throws(()=>uploadedVersion(log,previous));
});
test("PAP2209 previous read and absent annotation can converge; foreign, wrong message or split traffic never pass",()=>{
  assert.equal(deploymentState(d(previous,"old"),previous,target,message),"WAIT_PREVIOUS");
  assert.equal(deploymentState(d(target,""),previous,target,message),"WAIT_ANNOTATION");
  assert.equal(deploymentState(d(target),previous,target,message),"TARGET");
  for(const body of [d(other),d(target,"wrong"),d(target,message,50),{success:false},{success:true,result:{deployments:[{versions:[{version_id:target,percentage:100},{version_id:other,percentage:0}]}]}}]) assert.throws(()=>deploymentState(body,previous,target,message));
});
test("PAP2209 version metadata requires exact identity, tag and message",()=>{
  assert.equal(versionState(v(),target,message,tag),"TARGET");
  assert.equal(versionState(v(target,"",tag),target,message,tag),"WAIT_METADATA");
  for(const body of [v(other),v(target,"wrong"),v(target,message,"wrong"),{success:false}]) assert.throws(()=>versionState(body,target,message,tag));
});
test("PAP2209 bounded polling converges through stale previous and missing metadata",async()=>{
  const ds=[null,d(previous,"old"),d(target,""),d(target),d(target),d(target)];
  const vs=[null,v(target,"",tag),v()];
  let pauses=0;
  assert.equal(await waitForTarget({readDeployments:async()=>ds.shift(),readVersion:async()=>vs.shift(),previous,target,message,tag,pause:async()=>{pauses++;}}),target);
  assert.equal(pauses,5);
});
test("PAP2209 timeout and foreign version stop without accepting stale receipt",async()=>{
  let reads=0,pauses=0;
  const args={readDeployments:async()=>{reads++;return d(previous,"old");},readVersion:async()=>{throw new Error("must not read");},previous,target,message,tag,pause:async()=>{pauses++;}};
  await assert.rejects(waitForTarget(args),/timeout/);assert.equal(reads,12);assert.equal(pauses,11);
  await assert.rejects(waitForTarget({...args,readDeployments:async()=>d(other)}),/foreign/);
});
