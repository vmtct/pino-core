import test from "node:test";
import assert from "node:assert/strict";
import { assessReadOnlyStagingReceipt, collectReadOnlyStagingReceipt } from "./staging-platform-readonly-smoke.mjs";

const DB = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const SRC = ["0116_a.sql", "0117_b.sql"];
const VERSION = "9c94a730-6d4e-431d-ba08-94d144e10b60";
function worker(name, bindings) {
  return { name, bindings,
    deployments: [{ id: "d1", versions: [{version_id:VERSION, percentage:100}] }] };
}
function fixture() {
  return { observedAt:"2026-10-24T05:00:00Z", sourceMigrations:SRC,
    ledgerNames:["0116_a.sql"], fkQueryRowCount:0,
    workers: [
      worker("pino-core-staging", [
        {type:"d1",name:"DB",id:DB},
        {type:"r2_bucket",name:"MEDIA",bucket_name:"pino-media-staging"},
        {type:"secret_text",name:"SPEEDSMS_ACCESS_TOKEN"}
      ]),
      worker("pino-team-os-staging", [
        {type:"service",name:"PINO_CORE",service:"pino-core-staging"},
        {type:"service",name:"PINO_BO_CORE",service:"pino-core-staging"},
        {type:"send_email",name:"PINO_STAFF_PASSWORD_EMAIL"}
      ]),
      worker("pino-web-staging", [
        {type:"service",name:"PINO_CORE_PUBLIC",service:"pino-core-staging"}
      ])
    ] };
}

test("reports schema gap and outbound warning without granting functional acceptance", () => {
  const r = assessReadOnlyStagingReceipt(fixture());
  assert.equal(r.status,"OBSERVED_WITHOUT_RUNTIME_ACCEPTANCE");
  assert.equal(r.d1.migrationRows,1);
  assert.deepEqual(r.d1.pendingMigrationNames,["0117_b.sql"]);
  assert.equal(r.d1.foreignKeyCheck,"ZERO_ROWS");
  assert.ok(r.warnings.includes("OUTBOUND_CAPABILITY_PRESENT:pino-core-staging"));
  assert.ok(r.warnings.includes("OUTBOUND_CAPABILITY_PRESENT:pino-team-os-staging"));
  assert.equal(r.scope.writeTestAuthorized,false);
  assert.equal(r.scope.runtimeAclTested,false);
  assert.equal(r.scope.productionMutation,false);
});

test("misrouted production Core, D1 or R2 and broken FK blocks read-only smoke", () => {
  let x=fixture();x.workers[1].bindings[0].service="pino-core";
  assert.equal(assessReadOnlyStagingReceipt(x).status,"HOLD");
  x=fixture();x.workers[0].bindings[0].id="2f26900d-ffa0-40aa-9d4e-01b72eb4bd71";
  assert.equal(assessReadOnlyStagingReceipt(x).status,"HOLD");
  x=fixture();x.workers[0].bindings[1].bucket_name="pino-media";
  assert.equal(assessReadOnlyStagingReceipt(x).status,"HOLD");
  x=fixture();x.fkQueryRowCount=1;
  assert.equal(assessReadOnlyStagingReceipt(x).status,"HOLD");
  x=fixture();x.workers[0].deployments=[{ versions:[{version_id:VERSION,percentage:51}] }];
  assert.equal(assessReadOnlyStagingReceipt(x).status,"HOLD");
});

test("read-only collector calls only allowed GETs and fixed D1 SELECT queries", async () => {
  const stage=fixture();const visited=[];const token="REDACTED_WORKER_TOKEN"; const d1Token="REDACTED_D1_TOKEN";
  const fetchImpl=async (url,init)=>{
    const method=init.method;
    visited.push({url,method,body:init.body});
    assert.ok(url.startsWith("https://api.cloudflare.com/client/v4/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/"));
    assert.equal(init.headers.Authorization,"Bearer "+(method==="POST"?d1Token:token));
    const path=url.split("/accounts/952c3c8a236f8e4cbcf6ee10b86ad70c/")[1];
    let result;
    if (path.endsWith("/settings")) {
      assert.equal(method,"GET");
      const name=path.split("/")[2];
      result={bindings:stage.workers.find(w=>w.name===name).bindings
        .concat([{type:"secret_text",name:"MASK_ME",text:"do-not-emit-secret"}])};
    } else if(path.endsWith("/deployments")){
      assert.equal(method,"GET");
      const name=path.split("/")[2];
      result={deployments:stage.workers.find(w=>w.name===name).deployments};
    }else{
      assert.equal(method,"POST");
      assert.match(path,/^d1\/database\/a1eb92f1-66b8-4f03-a01b-73dfec1480f4\/query$/);
      const query=JSON.parse(init.body).sql;
      assert.ok([
        "SELECT name FROM d1_migrations ORDER BY id",
        "SELECT * FROM pragma_foreign_key_check LIMIT 1"
      ].includes(query));
      result=[{ results: query.includes("d1_migrations") ? [{name:"0116_a.sql"}]:[] }];
    }
    return {ok:true,status:200,async json(){return {success:true,result}}};
  };
  const r=await collectReadOnlyStagingReceipt({
    token,d1Token,fetchImpl,observedAt:stage.observedAt,sourceMigrations:SRC
  });
  assert.equal(r.status,"OBSERVED_WITHOUT_RUNTIME_ACCEPTANCE");
  assert.equal(visited.length,8);
  assert.equal(visited.filter(x=>x.method==="GET").length,6);
  assert.equal(visited.filter(x=>x.method==="POST").length,2);
  assert.equal(JSON.stringify(r).includes("do-not-emit-secret"),false);
  assert.equal(JSON.stringify(r).includes(token),false);
  assert.equal(JSON.stringify(r).includes(d1Token),false);
});

test("collector fails closed on missing Cloudflare token or API auth", async () => {
  await assert.rejects(() => collectReadOnlyStagingReceipt({
    token:undefined,d1Token:"separate",fetchImpl:async()=>{throw Error("MUST_NOT_CALL")},sourceMigrations:SRC
  }),/TOKEN_MISSING/);
  await assert.rejects(() => collectReadOnlyStagingReceipt({
    token:"x",d1Token:"separate",fetchImpl:async()=>({ok:false,status:403}),sourceMigrations:SRC
  }),/CLOUDFLARE_READONLY_HTTP_403/);
});

test("unknown migration and duplicate ledger fail",()=>{
  const x=fixture();x.ledgerNames=["0116_a.sql","0116_a.sql"];
  assert.equal(assessReadOnlyStagingReceipt(x).status,"HOLD");
  x.ledgerNames=["0116_a.sql","0999_unexpected.sql"];
  assert.equal(assessReadOnlyStagingReceipt(x).status,"HOLD");
});


test("collector refuses D1 requests when dedicated staging read token is missing", async () => {
  await assert.rejects(() => collectReadOnlyStagingReceipt({
    token:"worker-metadata-only", d1Token:undefined,
    fetchImpl: async()=>{throw Error("MUST_NOT_CALL")},sourceMigrations:SRC
  }),/D1_STAGING_READ_TOKEN_MISSING/);
});
