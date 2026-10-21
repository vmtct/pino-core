import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {describe,it} from "node:test";
import assert from "node:assert/strict";
import {PinoriaTvReplayOutbox} from "../src/modules/pinoria/application/pinoria-tv-replay-outbox";

/** Execute REAL outbox SQL against SQLite and migration 0136, not only D1 mocks. */
function fixture(){
  const sql=new DatabaseSync(":memory:");
  sql.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE centers(id TEXT PRIMARY KEY);
    CREATE TABLE display_definitions(id TEXT PRIMARY KEY, status TEXT, runtime_type TEXT,scope_type TEXT,scope_id TEXT);
    CREATE TABLE display_devices(id TEXT PRIMARY KEY,status TEXT,center_id TEXT);
    CREATE TABLE display_runtime_sessions(id TEXT PRIMARY KEY,display_id TEXT,device_id TEXT,status TEXT,expires_at TEXT,last_seen_at TEXT,effective_scope_type TEXT,effective_scope_id TEXT);
    CREATE TABLE pinoria_tv_presentation_events(id TEXT PRIMARY KEY,center_id TEXT,claimed_at TEXT,completed_at TEXT);
    CREATE TABLE command_receipts(id TEXT PRIMARY KEY,command_scope TEXT,idempotency_key_hash TEXT,request_fingerprint TEXT,subject_id TEXT,result_json TEXT CHECK(json_valid(result_json)),completed_at TEXT,UNIQUE(command_scope,idempotency_key_hash));
  `);
  sql.exec(readFileSync(new URL("../migrations/0136_pinoria_tv_replay_commands.sql",import.meta.url),"utf8"));
  const now=new Date().toISOString();
  sql.prepare("INSERT INTO centers VALUES (?)").run("center");
  sql.prepare("INSERT INTO display_definitions VALUES (?,?,?,?,?)").run("display","ACTIVE","PINORIA_HOUSE","CENTER","center");
  sql.prepare("INSERT INTO display_devices VALUES (?,?,?)").run("device","ACTIVE","center");
  sql.prepare("INSERT INTO display_runtime_sessions VALUES (?,?,?,?,?,?,?,?)").run("session","display","device","ACTIVE",new Date(Date.now()+180000).toISOString(),now,"CENTER","center");
  sql.prepare("INSERT INTO pinoria_tv_presentation_events VALUES (?,?,?,?)").run("presentation","center",now,null);
  const d1={prepare:(statement:string)=>({bind:(...values:unknown[])=>({
    run:()=>Promise.resolve({meta:{changes:Number(sql.prepare(statement).run(...values as (string|number|null)[]).changes)}}),
    first:()=>Promise.resolve(sql.prepare(statement).get(...values as (string|number|null)[])??null),
  })})} as unknown as D1Database;
  return {sql,outbox:new PinoriaTvReplayOutbox(d1)};
}

void describe("PAP-665 actual SQLite replay command runtime SQL",()=>{
  void it("dispatches once, enforces one pending, reads by live session, ACKs and retries safely",async()=>{
    const {sql,outbox}=fixture();
    try{
      const now=new Date().toISOString();
      const dispatch=outbox.prepareDispatch("center","display","session","presentation","a".repeat(64),"b".repeat(64),now);
      const result=await dispatch.statement.run();
      assert.equal(result.meta.changes,1);
      const pending=await outbox.pendingForRuntime("center","display","session");
      assert.equal(pending?.id,dispatch.commandId);
      assert.equal(pending?.revision,1);
      assert.equal(pending?.presentationId,"presentation");
      const second=outbox.prepareDispatch("center","display","session","presentation","c".repeat(64),"d".repeat(64),now);
      assert.equal((await second.statement.run()).meta.changes,0);
      await outbox.prepareDispatchReceipt(dispatch.commandId,"presentation","a".repeat(64),"b".repeat(64),now).run();
      assert.equal(sql.prepare("SELECT json_valid(result_json) AS valid FROM command_receipts").get()?.valid,1);
      assert.equal(await outbox.acknowledgeForRuntime("center","display","session",dispatch.commandId,1),true);
      assert.equal(await outbox.acknowledgeForRuntime("center","display","session",dispatch.commandId,1),true);
      assert.equal(await outbox.pendingForRuntime("center","display","session"),null);
      assert.equal(await outbox.acknowledgeForRuntime("center","display","session",dispatch.commandId,2),false);
    }finally{sql.close();}
  });
  void it("fail-closed receipt rolls back transaction when dispatch CAS rejects",async()=>{
    const {sql,outbox}=fixture();
    try{
      const now=new Date().toISOString();
      const first=outbox.prepareDispatch("center","display","session","presentation","a".repeat(64),"b".repeat(64),now);
      assert.equal((await first.statement.run()).meta.changes,1);
      const second=outbox.prepareDispatch("center","display","session","presentation","c".repeat(64),"d".repeat(64),now);
      const receipt=outbox.prepareDispatchReceipt(second.commandId,"presentation","c".repeat(64),"d".repeat(64),now);
      sql.exec("BEGIN IMMEDIATE");
      try{
        assert.equal((await second.statement.run()).meta.changes,0);
        await assert.rejects(receipt.run(),/CHECK constraint failed/);
        sql.exec("COMMIT");
        assert.fail("invalid receipt must abort transaction");
      }catch(error){
        if(sql.isTransaction)sql.exec("ROLLBACK");
        if(error instanceof assert.AssertionError)throw error;
      }
      assert.equal(sql.prepare("SELECT COUNT(*) AS total FROM pinoria_tv_replay_commands").get()?.total,1);
      assert.equal(sql.prepare("SELECT COUNT(*) AS total FROM command_receipts").get()?.total,0);
    }finally{sql.close();}
  });
  void it("rejects ACK after session expires without mutating pending command",async()=>{
    const {sql,outbox}=fixture();
    try{
      const command=outbox.prepareDispatch("center","display","session","presentation","a".repeat(64),"b".repeat(64),new Date().toISOString());
      assert.equal((await command.statement.run()).meta.changes,1);
      sql.prepare("UPDATE display_runtime_sessions SET expires_at=? WHERE id='session'").run("2020-01-01T00:00:00.000Z");
      assert.equal(await outbox.acknowledgeForRuntime("center","display","session",command.commandId,1),false);
      assert.equal(sql.prepare("SELECT resolution FROM pinoria_tv_replay_commands WHERE id=?").get(command.commandId)?.resolution,"PENDING");
    }finally{sql.close();}
  });
  void it("revocation after dispatch fences read, ACK and ACK retry",async()=>{
    const {sql,outbox}=fixture();
    try{
      const now=new Date().toISOString();
      const first=outbox.prepareDispatch("center","display","session","presentation","a".repeat(64),"b".repeat(64),now);
      assert.equal((await first.statement.run()).meta.changes,1);
      sql.prepare("UPDATE display_devices SET status='REVOKED' WHERE id='device'").run();
      assert.equal(await outbox.pendingForRuntime("center","display","session"),null);
      assert.equal(await outbox.acknowledgeForRuntime("center","display","session",first.commandId,1),false);
      assert.equal(sql.prepare("SELECT resolution FROM pinoria_tv_replay_commands WHERE id=?").get(first.commandId)?.resolution,"PENDING");
      sql.prepare("UPDATE display_devices SET status='ACTIVE' WHERE id='device'").run();
      assert.equal(await outbox.acknowledgeForRuntime("center","display","session",first.commandId,1),true);
      sql.prepare("UPDATE display_devices SET status='REVOKED' WHERE id='device'").run();
      assert.equal(await outbox.acknowledgeForRuntime("center","display","session",first.commandId,1),false);
    }finally{sql.close();}
  });
  void it("reassignment to another Center fences dispatch, runtime read and ACK",async()=>{
    const {sql,outbox}=fixture();
    try{
      const command=outbox.prepareDispatch("center","display","session","presentation","a".repeat(64),"b".repeat(64),new Date().toISOString());
      sql.prepare("UPDATE display_devices SET center_id='foreign-center' WHERE id='device'").run();
      assert.equal((await command.statement.run()).meta.changes,0);
      sql.prepare("UPDATE display_devices SET center_id='center' WHERE id='device'").run();
      assert.equal((await command.statement.run()).meta.changes,1);
      assert.ok(await outbox.pendingForRuntime("center","display","session"));
      sql.prepare("UPDATE display_devices SET center_id='foreign-center' WHERE id='device'").run();
      assert.equal(await outbox.pendingForRuntime("center","display","session"),null);
      assert.equal(await outbox.acknowledgeForRuntime("center","display","session",command.commandId,1),false);
      assert.equal(sql.prepare("SELECT resolution FROM pinoria_tv_replay_commands WHERE id=?").get(command.commandId)?.resolution,"PENDING");
    }finally{sql.close();}
  });
  void it("does not admit dispatch when device is revoked",async()=>{
    const {sql,outbox}=fixture();
    try{
      sql.prepare("UPDATE display_devices SET status='REVOKED' WHERE id='device'").run();
      const statement=outbox.prepareDispatch("center","display","session","presentation","a".repeat(64),"b".repeat(64),new Date().toISOString()).statement;
      assert.equal((await statement.run()).meta.changes,0);
    }finally{sql.close();}
  });
});