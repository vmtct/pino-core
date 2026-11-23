import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { createRequestContext } from "../src/app/request-context";
import { AccessService } from "../src/modules/access-control/application/access-service";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { prepareNewStaffPinCredential, StaffPinService } from "../src/modules/access-control/application/staff-pin-service";
import { PinoriaHouseService } from "../src/modules/pinoria/application/pinoria-house-service";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { PinoriaPlsLedgerService } from "../src/modules/pinoria/application/pinoria-pls-ledger-service";
import { DomainError } from "../src/platform/errors/domain-error";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const migrationNames = readdirSync(new URL("../migrations/", import.meta.url))
  .filter(name => name.endsWith(".sql") && Number(name.slice(0,4)) <= 45)
  .sort();
assert.equal(migrationNames.at(-1), "0045_syllabus_delivery_window_authority.sql");

const sqlite = new DatabaseSync(":memory:");
sqlite.exec("PRAGMA foreign_keys = ON");
for (const name of migrationNames) sqlite.exec(readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8"));
// PAP-2102: the historical 0045 horizon predates Shop and Wish. Keep the
// original migration horizon and emulate only empty post-horizon spend sources
// for the current service's read projection. Use the actual canonical view SQL,
// not a second balance formula; full 0189 upgrade/settlement is tested separately.
sqlite.exec("CREATE TABLE pinoria_shop_purchases(student_profile_id TEXT NOT NULL, price_pls INTEGER NOT NULL)");
sqlite.exec("CREATE TABLE pinoria_wish_pls_debits(id TEXT PRIMARY KEY, student_profile_id TEXT NOT NULL, unit_cost INTEGER NOT NULL, draw_count INTEGER NOT NULL)");
sqlite.exec("CREATE TABLE pinoria_wish_pls_refunds(debit_id TEXT PRIMARY KEY)");
const currentMigration = readFileSync(new URL("../migrations/0189_pinoria_pls_wish_atomic_economy.sql", import.meta.url), "utf8");
const balanceView = currentMigration.match(/CREATE VIEW pinoria_pls_balances AS[\s\S]*?FROM student_profiles s;/)?.[0];
assert.ok(balanceView, "Canonical net PLS view must exist in migration 0189");
sqlite.exec(balanceView);

for (const absent of ["pinoria_resource_wallets", "pinoria_pls_wallets", "pinoria_pls_ledger"]) {
  assert.equal(Number((sqlite.prepare("SELECT count(*) total FROM sqlite_master WHERE type='table' AND name=?").get(absent) as {total:number}).total), 0);
}

class SqliteD1 {
  constructor(private readonly db: DatabaseSync) {}
  prepare(sql:string){return new SqlitePrepared(this.db,sql,[]);}
  batch(statements:D1PreparedStatement[]):Promise<D1Result[]>{
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const results:D1Result[]=[];
      for(const statement of statements) results.push((statement as unknown as SqlitePrepared).run());
      this.db.exec("COMMIT");
      return Promise.resolve(results);
    } catch(error) {
      this.db.exec("ROLLBACK");
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  }
}

class SqlitePrepared {
  constructor(private readonly db:DatabaseSync, readonly sql:string, readonly args:unknown[]) {}
  bind(...args:unknown[]){return new SqlitePrepared(this.db,this.sql,args);}
  first<T>():T|null{return (this.db.prepare(this.sql).get(...this.values()) as T|undefined) ?? null;}
  all<T>():D1Result<T>{return {success:true,results:this.db.prepare(this.sql).all(...this.values()) as T[],meta:{} as D1Meta & Record<string, unknown>};}
  run():D1Result{const result=this.db.prepare(this.sql).run(...this.values());return {success:true,results:[],meta:{changes:Number(result.changes)} as D1Meta & Record<string, unknown>};}
  private values():SQLInputValue[]{return this.args as SQLInputValue[];}
}

const db = new SqliteD1(sqlite) as unknown as D1Database;
const studentProfileId = createCanonicalId<"student_profile">();
const at = "2026-08-30T10:00:00.000Z";
sqlite.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version) VALUES(?,?,2018,'YEAR_ONLY','ACTIVE',?,?,1)`).run(studentProfileId,"Prod 0045 PLS learner",at,at);
// PAP-2273 · Core migration verification and M3 handoff packet:
// This 0001..0045 historical fixture predates migration 0202, while current
// PLS and Pinoria House reads use this Student identity projection.
// Model only their id/display_name/status fields; no Person or legacy
// demographic data is synthesized for this historical migration horizon.
sqlite.exec("CREATE VIEW student_profile_identity_view AS SELECT id,display_name,status FROM student_profiles");

const service = new PinoriaPlsLedgerService(db, () => new Date(at));
const context = createRequestContext("production");
const first = await service.ingest(context, reward("receipt-a",10,at));
const replay = await service.ingest(context, reward("receipt-a",10,at));
const secondAt = "2026-08-30T10:00:01.000Z";
const second = await service.ingest(context, reward("receipt-b",20,secondAt));
assert.deepEqual({balanceAfter:first.balanceAfter,replayed:first.replayed},{balanceAfter:10,replayed:false});
assert.deepEqual({balanceAfter:replay.balanceAfter,replayed:replay.replayed,ledgerId:replay.ledgerId},{balanceAfter:10,replayed:true,ledgerId:first.ledgerId});
assert.equal(second.balanceAfter,30);
assert.equal((await service.balance(studentProfileId)).balance,30);
assert.equal((sqlite.prepare("SELECT count(*) total FROM command_receipts WHERE command_scope='pinoria.pls.toppi_practice.v1' AND subject_id=?").get(studentProfileId) as {total:number}).total,2);
assert.equal((sqlite.prepare("SELECT count(*) total FROM audit_events WHERE action='PINORIA_PLS_EARNED' AND subject_id=?").get(studentProfileId) as {total:number}).total,2);
await assert.rejects(service.ingest(context,reward("receipt-a",11,at)),(error:unknown)=>error instanceof DomainError && error.code==="PLATFORM_CONFLICT");


await ensurePermissionRegistry(db, context);
const managerUserId = createCanonicalId<"access_user">();
const staffMemberId = createCanonicalId<"staff_member">();
const staffUserId = createCanonicalId<"access_user">();
const managerRoleId = createCanonicalId<"access_role">();
const staffRoleId = createCanonicalId<"access_role">();
const managerAssignmentId = createCanonicalId<"access_role_assignment">();
const staffAssignmentId = createCanonicalId<"access_role_assignment">();
const staffEmail = "prod0045-staff@pino.invalid";
sqlite.prepare(`INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).run(staffMemberId,"Prod 0045 Staff",at,at);
sqlite.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,NULL,'active',?,?)`).run(managerUserId,at,at);
sqlite.prepare(`INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)`).run(staffUserId,staffMemberId,at,at);
sqlite.prepare(`INSERT INTO access_roles(id,role_key,display_name,role_type,status,description,created_at,updated_at,archived_at) VALUES(?,?,?,'custom','active',NULL,?,?,NULL)`).run(managerRoleId,"prod0045-manager","Prod 0045 Manager",at,at);
sqlite.prepare(`INSERT INTO access_roles(id,role_key,display_name,role_type,status,description,created_at,updated_at,archived_at) VALUES(?,?,?,'custom','active',NULL,?,?,NULL)`).run(staffRoleId,"prod0045-staff","Prod 0045 Staff",at,at);
sqlite.prepare(`INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key='access.user.manage'`).run(managerRoleId,at);
sqlite.prepare(`INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key='team.bo.access'`).run(staffRoleId,at);
sqlite.prepare(`INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,effective_until,status,created_at,created_by_user_id,removed_at,removed_by_user_id) VALUES(?,?,?,'GLOBAL',NULL,?,NULL,'active',?,?,NULL,NULL)`).run(managerAssignmentId,managerUserId,managerRoleId,at,at,managerUserId);
sqlite.prepare(`INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,effective_until,status,created_at,created_by_user_id,removed_at,removed_by_user_id) VALUES(?,?,?,'GLOBAL',NULL,?,NULL,'active',?,?,NULL,NULL)`).run(staffAssignmentId,staffUserId,staffRoleId,at,at,managerUserId);

const staffPrincipal: AccessPrincipal = { userId: staffUserId, staffMemberId, externalProvider: "local_password", externalSubject: "prod0045-staff-subject", email: staffEmail };
const access = new AccessService(db);
await access.authorizeSurface(staffPrincipal,"BO",{});
const pepper = "prod0045-staff-pin-pepper-32-bytes-minimum";
const staffPins = new StaffPinService(db,pepper,()=>new Date(at));
assert.equal((await staffPins.status(staffPrincipal)).state,"NOT_CONFIGURED");
const activeCredential = await prepareNewStaffPinCredential(db,staffUserId,staffEmail,"123456",pepper,at,"ACTIVE");
await db.batch([activeCredential.statement]);
assert.equal((await staffPins.status(staffPrincipal)).state,"ACTIVE");
const login = await staffPins.login(context,{loginIdentifier:staffEmail,pin:"123456"});
assert.equal(login.principal.userId,staffUserId);
assert.equal((await staffPins.resolve(login.token)).userId,staffUserId);
await staffPins.revoke(login.token);
await assert.rejects(staffPins.resolve(login.token),(error:unknown)=>error instanceof DomainError && error.code==="ACCESS_STAFF_PIN_SESSION_INVALID");
await assert.rejects(prepareNewStaffPinCredential(db,createCanonicalId<"access_user">(),"bootstrap@pino.invalid","654321",pepper,at,"ROTATION_REQUIRED"),(error:unknown)=>error instanceof DomainError && error.code==="ACCESS_STAFF_PIN_CONFIGURATION_UNAVAILABLE");

const centerId = createCanonicalId<"center">();
sqlite.prepare(`INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,?,'Asia/Ho_Chi_Minh','active',?,?)`).run(centerId,"prod0045","Prod 0045 Center",at,at);
const house = new PinoriaHouseService(db,()=>new Date(at));
assert.deepEqual(await house.snapshot(centerId),{centerId,cursor:0,learners:[]});
assert.deepEqual(await house.events(centerId,0,100),{centerId,after:0,cursor:0,events:[]});

sqlite.close();
console.log("Verified Toppi PLS plus Core Staff/BO/Pinoria TV on historical D1 horizon 0001..0045 with explicit empty post-horizon spend projection fixture.");

function reward(sourceReceiptId:string,amount:number,earnedAt:string){return{studentProfileId,sourceReceiptId,sourceLearnerRef:"top_lrn_prod0045",rewardCode:"PLS" as const,amount,earnedAt};}
