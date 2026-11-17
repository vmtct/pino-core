import {readFileSync} from "node:fs";
import {findCodexInvocationViolations,PROCESS_LAUNCH_POLICY} from "./lib/codex-audit-boundary.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {parseWindowAuthority,findLiveApproval,reconcileWindow} from "./pap2098-release-controller.mjs";
const sourceSha="a".repeat(40),previousSourceSha="b".repeat(40),previousVersionId="00000000-0000-4000-8000-000000000001",cleanVersion="00000000-0000-4000-8000-000000000002",admittedVersion="00000000-0000-4000-8000-000000000003";
const p={kind:"PAP2098_STAGING_WINDOW_V1",sourceSha,previousSourceSha,previousVersionId,releaseReceipt:"PAP-2098#1"};
const issue={state:"open",user:{login:"vmtct"},title:"[GPT] PAP-2098 Staging custom attribute cutover",body:JSON.stringify(p)};
const hash=createHash("sha256").update(issue.body).digest("hex");
test("exact Founder authority only",()=>{
 assert.deepEqual(parseWindowAuthority(issue,hash,sourceSha),p);
 for(const x of [{state:"closed"},{user:{login:"other"}},{body:issue.body+" "},{title:"generic"}])assert.throws(()=>parseWindowAuthority({...issue,...x},hash,sourceSha));
 assert.throws(()=>parseWindowAuthority(issue,hash,previousSourceSha));
});
const window={sourceSha,runId:"1",digest:"c".repeat(64),founderUserId:"synthetic-founder",releaseReceipt:p.releaseReceipt,startedAt:"2026-11-17T00:00:00.000Z",deadline:"2026-11-17T00:12:00.000Z"};
const a={kind:"PAP2098_LIVE_V1",sourceSha,runId:"1",digest:window.digest,founderUserId:window.founderUserId,approvalReceipt:"PAP-2098#2",previewVerified:true};
const comment={id:4,user:{login:"vmtct"},created_at:"2026-11-17T00:01:00Z",updated_at:"2026-11-17T00:01:00Z",body:JSON.stringify(a)};
test("distinct unedited actual Founder comment binds exact window and preview",()=>{
 assert.equal(findLiveApproval([comment],window).commentId,4);
 for(const x of [{user:{login:"other"}},{updated_at:"2026-11-17T00:02:00Z"},{created_at:"2026-11-16T23:59:00Z",updated_at:"2026-11-16T23:59:00Z"},{body:JSON.stringify({...a,approvalReceipt:p.releaseReceipt})},{body:JSON.stringify({...a,digest:"d".repeat(64)})},{body:JSON.stringify({...a,previewVerified:false})}])assert.equal(findLiveApproval([{...comment,...x}],window),null);
 assert.throws(()=>findLiveApproval([comment,{...comment,id:5}],window));
});
function fixture({state="PRESTATE",attempted=true,barrier=true,active=admittedVersion,drift=false}={}){
 let v=active;const calls=[];let drained=false;
 const c={previousVersionId,cleanVersion,admittedVersion,admissionAttempted:attempted,preSnapshotDigest:"pre",postSnapshotDigest:"post",deadline:window.deadline};
 const io={active:async()=>v,deploy:async(next,expected,phase)=>{assert.equal(v,expected);calls.push(phase);v=next;},verifyClean:async id=>{assert.equal(id,cleanVersion);calls.push("verify-clean");},observe:async()=>({state,snapshotDigest:state==="COMMITTED"?"post":drift?"different":"pre",deadlineBarrier:barrier||drained}),waitUntilDeadline:async()=>{calls.push("deadline");drained=true;}};
 return {c,io,calls,get active(){return v}};
}
test("commit cleans same source, never predecessor",async()=>{const f=fixture({state:"COMMITTED",barrier:false});assert.equal(await reconcileWindow(f.io,f.c),"COMMITTED_CLEAN");assert.equal(f.active,cleanVersion);assert.deepEqual(f.calls,["disarm","verify-clean"]);});
test("abort after admission disarms, waits primary barrier, then rolls back",async()=>{const f=fixture({barrier:false});assert.equal(await reconcileWindow(f.io,f.c),"ABORTED_PRESTATE");assert.equal(f.active,previousVersionId);assert.deepEqual(f.calls,["disarm","verify-clean","deadline","verify-clean","abort"]);});
test("unknown or changed state never rolls back",async()=>{for(const opts of [{state:"UNKNOWN"},{drift:true},{active:"other"},{active:previousVersionId}]){const f=fixture(opts);await assert.rejects(()=>reconcileWindow(f.io,f.c));assert.ok(!f.calls.includes("abort"));}});
test("no admission abort remains bounded",async()=>{const f=fixture({attempted:false,active:cleanVersion,barrier:false});assert.equal(await reconcileWindow(f.io,f.c),"ABORTED_PRESTATE");assert.deepEqual(f.calls,["verify-clean","abort"]);});

test("structural authority admits exact controller only",()=>{
 const path="scripts/pap2098-release-controller.mjs";
 const source=readFileSync(new URL("./pap2098-release-controller.mjs",import.meta.url),"utf8");
 assert.deepEqual(PROCESS_LAUNCH_POLICY[path],{apis:["spawnSync"],executables:["git","gh","npx"]});
 assert.deepEqual(findCodexInvocationViolations(path,source),[]);
 assert.ok(findCodexInvocationViolations("scripts/unregistered-release-controller.mjs",source).length>0);
 for(const extra of [
 'spawnSync("bash",["-c","true"]);',
 'spawnSync("codex",["exec"]);',
 'spawnSync(process.env.EXECUTABLE,[]);',
 'import {execFileSync} from "node:child_process"; execFileSync("git",[]);'
 ])assert.ok(findCodexInvocationViolations(path,source+"\n"+extra).length>0,extra);
});
