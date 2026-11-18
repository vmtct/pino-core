import {test} from "node:test";
import assert from "node:assert/strict";
import {ADMISSION,assertExecution,provision} from "./pap2033-wish-learner-staging";
const sha="a".repeat(40);
const env={GITHUB_ACTIONS:"true",GITHUB_REPOSITORY:"vmtct/pino-core",GITHUB_ACTOR:"vmtct",GITHUB_REF:"refs/heads/main",PINO_APP_ENV:"staging",PAP2033_LEARNER_ISSUE:"PAP-2033",PAP2033_LEARNER_CONFIRM:ADMISSION,PAP2033_LEARNER_STAGING_D1_ID:"a1eb92f1-66b8-4f03-a01b-73dfec1480f4",CLOUDFLARE_ACCOUNT_ID:"952c3c8a236f8e4cbcf6ee10b86ad70c",CORE_SHA:sha,GITHUB_SHA:sha,GITHUB_RUN_ID:"123",CLOUDFLARE_API_TOKEN:"synthetic-test"};
void test("exact protected staging execution only",()=>{
 assert.deepEqual(assertExecution(env),{coreSha:sha,workflowRunId:"123"});
 for(const k of Object.keys(env))assert.throws(()=>assertExecution({...env,[k]:undefined}));
 for(const k of Object.keys(env).filter(k=>k!=="CLOUDFLARE_API_TOKEN"))assert.throws(()=>assertExecution({...env,[k]:"invalid"}));
});
void test("invalid execution refuses all database access",async()=>{
 await assert.rejects(provision({prepare(){throw Error("unexpected db access")}} as unknown as D1Database,{coreSha:"x",workflowRunId:"123"}),/INVALID_EXECUTION/);
});
void test("each missing or conflicting precondition fails before business writer",async()=>{
 const expected=["MIGRATION_REQUIRED","CENTER_REQUIRED","CENTER_RECEIPT_REQUIRED","POLICY_REQUIRED","BANNER_REQUIRED","CENTER_NOT_EMPTY","STUDENT_EXISTS","GUARDIAN_EXISTS","REWARD_EXISTS"];
 for(let fail=0;fail<expected.length;fail++){
  let reads=0;
  const db={prepare(sql:string){assert.match(sql,/^SELECT COUNT/);return{bind(){return this},first(){const i=reads++;return Promise.resolve({n:i===fail?(i<5?0:1):(i<5?1:0)})}}}};
  await assert.rejects(provision(db as unknown as D1Database,{coreSha:sha,workflowRunId:"123"}),new RegExp(expected[fail]!));
  assert.equal(reads,fail+1);
 }
});