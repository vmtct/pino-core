/** PAP-763 · Reception Operational Ready / Epic PAP-759 · SCH-OPENING-EVIDENCE.
 * SQLite execution of the actual parameterized query against schema-shaped local fixtures.
 * Existing own-schedule authorization is substituted at boundary, not authenticated G4.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { ReceptionScheduledSlotReader } from "../src/modules/workforce/application/reception-scheduled-slot-reader";
import type { AccessPrincipal } from "../src/modules/access-control/domain/types";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";
import type { StaffShiftAssignment } from "../src/modules/workforce/domain/shift-operations";

function id<T extends string>(n: number) {
  return parseCanonicalId<T>(`00000000-0000-7000-8000-${String(n).padStart(12,"0")}`);
}
const center = id<"center">(1), other = id<"center">(2);
const template = id<"shift_template">(3), nextTemplate = id<"shift_template">(4);
const staff = id<"staff_member">(5), coworker = id<"staff_member">(6);
const user = id<"access_user">(7), coworkerUser = id<"access_user">(8);
const date = "2026-11-14", at = "2026-11-14T01:00:00.000Z";
const actor = (staffMemberId = staff, userId = user): AccessPrincipal => ({
  userId, staffMemberId, externalProvider: "local_password",
  externalSubject: "fixture-only", email: "pap763@example.invalid",
});
function assignment(n: number, staffMemberId = staff, centerId = center,
  workDate = date, shiftTemplateId = template): StaffShiftAssignment {
  return {
    id: id<"shift_assignment">(n), staffMemberId, centerId, workDate, shiftTemplateId,
    timeBasis: "SHIFT_TEMPLATE", coverageMode: "FULL_SHIFT",
    effectiveStartLocal: workDate+"T08:00", effectiveEndLocal: workDate+"T12:00",
    coverageSource: null, coverageDecidedByUserId: null, coverageDecidedAt: null,
    termWeekId: null, status: "ACTIVE", assignedByUserId: user, assignedAt: at,
    cancelledByUserId: null, cancelledAt: null, cancellationReason: null,
    replacesAssignmentId: null, createdAt: at, updatedAt: at,
  };
}

function fixture() {
  const sql = new DatabaseSync(":memory:");
  sql.exec(`
    CREATE TABLE workforce_shift_templates(id TEXT,scope_type TEXT,center_id TEXT,start_local_time TEXT,end_local_time TEXT,status TEXT DEFAULT 'ACTIVE');
    CREATE TABLE workforce_shift_assignments(id TEXT,staff_member_id TEXT,center_id TEXT,work_date TEXT,shift_template_id TEXT,status TEXT,coverage_mode TEXT DEFAULT 'FULL_SHIFT',effective_start_local TEXT,effective_end_local TEXT);
    CREATE TABLE workforce_staff_members(id TEXT,status TEXT);
    CREATE TABLE access_users(id TEXT,staff_member_id TEXT,status TEXT);
    CREATE TABLE centers(id TEXT,status TEXT);
    CREATE TABLE workforce_shift_role_assignments(shift_assignment_id TEXT,status TEXT,role_type TEXT,target_type TEXT,target_id TEXT);
  `);
  const rows = [
    assignment(11), assignment(12,coworker),
    assignment(13,staff,other), assignment(14,staff,center,"2026-11-15"),
    assignment(15,staff,center,date,nextTemplate),
  ];
  const insert = (statement: string, parameters: SQLInputValue[]) => sql.prepare(statement).run(...parameters);
  for (const c of [center,other]) insert("INSERT INTO centers VALUES(?,'active')",[c]);
  for (const s of [staff,coworker]) insert("INSERT INTO workforce_staff_members VALUES(?,'active')",[s]);
  insert("INSERT INTO access_users VALUES(?,?,'active')",[user,staff]);
  insert("INSERT INTO access_users VALUES(?,?,'active')",[coworkerUser,coworker]);
  insert("INSERT INTO workforce_shift_templates(id,scope_type,center_id,start_local_time,end_local_time) VALUES(?,'GLOBAL',NULL,'08:00','12:00')",[template]);
  insert("INSERT INTO workforce_shift_templates(id,scope_type,center_id,start_local_time,end_local_time) VALUES(?,'CENTER',?,'13:00','17:00')",[nextTemplate,center]);
  for (const a of rows) {
    insert("INSERT INTO workforce_shift_assignments(id,staff_member_id,center_id,work_date,shift_template_id,status) VALUES(?,?,?,?,?,'ACTIVE')",
      [a.id,a.staffMemberId,a.centerId,a.workDate,a.shiftTemplateId]);
    insert("INSERT INTO workforce_shift_role_assignments VALUES(?,'ACTIVE','FRONT_DESK','CENTER',?)",
      [a.id,a.centerId]);
  }
  let dbReads = 0;
  let denied = false;
  const db = { prepare(statement: string) {
    dbReads++;
    return { bind(...params: SQLInputValue[]) {
      return { first: () => Promise.resolve(sql.prepare(statement).get(...params) ?? null) };
    } };
  } } as unknown as D1Database;
  const reader = new ReceptionScheduledSlotReader(db, {
    listOwnAssignments(principal,input) {
      if (denied) return Promise.reject(new Error("EXISTING_SCHEDULE_AUTH_DENIED"));
      return Promise.resolve(rows.filter(a => a.staffMemberId===principal.staffMemberId &&
        a.centerId===input.centerId && a.workDate===input.startDate && input.endDate===a.workDate));
    },
  });
  return { sql, reader, reads: () => dbReads, deny: () => { denied=true; } };
}
void test("PAP-763 repository reader produces same logical slot for co-staff; no READY or staff assignment id", async () => {
  const { sql,reader } = fixture();
  try {
    const a = await reader.readOwnFrontDeskSlot(actor(),center,date,template);
    const b = await reader.readOwnFrontDeskSlot(actor(coworker,coworkerUser),center,date,template);
    assert.deepEqual(a,b);
    assert.ok(a);
    assert.deepEqual(a.key,{centerId:center,workDate:date,shiftTemplateId:template});
    assert.equal(a.startLocalTime,"08:00");
    assert.equal(a.endLocalTime,"12:00");
    assert.equal(a.readyState,"NOT_READ");
    assert.equal(a.readyWriteAuthorization,"NOT_EVALUATED");
    assert.ok(!("assignmentId" in a));
  } finally { sql.close(); }
});
void test("PAP-763 slot key distinguishes same GLOBAL template across Center/day and separate templates", async () => {
  const {sql,reader}=fixture();
  try {
    const a=await reader.readOwnFrontDeskSlot(actor(),center,date,template);
    const b=await reader.readOwnFrontDeskSlot(actor(),other,date,template);
    const c=await reader.readOwnFrontDeskSlot(actor(),center,"2026-11-15",template);
    const e=await reader.readOwnFrontDeskSlot(actor(),center,date,nextTemplate);
    assert.ok(a&&b&&c&&e);
    assert.notDeepEqual(a.key,b.key);
    assert.notDeepEqual(a.key,c.key);
    assert.notDeepEqual(a.key,e.key);
    assert.equal(e.startLocalTime,"13:00");
  } finally { sql.close(); }
});
void test("PAP-763 existing own schedule authorizer denial stops new DB read", async () => {
  const {sql,reader,reads,deny}=fixture();
  try {
    deny();
    await assert.rejects(reader.readOwnFrontDeskSlot(actor(),center,date,template),/EXISTING_SCHEDULE_AUTH_DENIED/);
    assert.equal(reads(),0);
  } finally { sql.close(); }
});
void test("PAP-763 no assignment, user/staff mismatch, inactive role or wrong target do not resolve", async () => {
  const {sql,reader,reads}=fixture();
  try {
    assert.equal(await reader.readOwnFrontDeskSlot(actor(),center,"2026-11-16",template),null);
    assert.equal(reads(),0);
    await assert.rejects(reader.readOwnFrontDeskSlot(actor(staff,coworkerUser),center,date,template));
    sql.prepare("UPDATE access_users SET status='inactive' WHERE id=?").run(user);
    await assert.rejects(reader.readOwnFrontDeskSlot(actor(),center,date,template));
    sql.prepare("UPDATE access_users SET status='active' WHERE id=?").run(user);
    sql.prepare("UPDATE workforce_shift_role_assignments SET status='CANCELLED' WHERE shift_assignment_id=?").run(id<"shift_assignment">(11));
    assert.equal(await reader.readOwnFrontDeskSlot(actor(),center,date,template),null);
    sql.prepare("UPDATE workforce_shift_role_assignments SET status='ACTIVE',target_id=? WHERE shift_assignment_id=?").run(other,id<"shift_assignment">(11));
    assert.equal(await reader.readOwnFrontDeskSlot(actor(),center,date,template),null);
  } finally { sql.close(); }
});
void test("PAP-763 stale assignment read, wrong template scope or inactive staff fail current SQL readback", async () => {
  const {sql,reader}=fixture();
  try {
    sql.prepare("UPDATE workforce_shift_assignments SET status='CANCELLED' WHERE id=?").run(id<"shift_assignment">(11));
    assert.equal(await reader.readOwnFrontDeskSlot(actor(),center,date,template),null);
    sql.prepare("UPDATE workforce_shift_templates SET center_id=? WHERE id=?").run(other,nextTemplate);
    assert.equal(await reader.readOwnFrontDeskSlot(actor(),center,date,nextTemplate),null);
    sql.prepare("UPDATE workforce_staff_members SET status='inactive' WHERE id=?").run(coworker);
    assert.equal(await reader.readOwnFrontDeskSlot(actor(coworker,coworkerUser),center,date,template),null);
  } finally { sql.close(); }
});

void test("PAP-2966 Reception reads assigned hours outside the template",async()=>{
  const {sql,reader}=fixture();
  try{
    sql.prepare("UPDATE workforce_shift_assignments SET coverage_mode='CUSTOM_RANGE',effective_start_local=?,effective_end_local=? WHERE id=?").run(date+"T17:15",date+"T23:59",assignment(11).id);
    const slot=await reader.readOwnFrontDeskSlot(actor(),center,date,template);
    assert.equal(slot?.startLocalTime,"17:15");
    assert.equal(slot?.endLocalTime,"23:59");
  }finally{sql.close();}
});
