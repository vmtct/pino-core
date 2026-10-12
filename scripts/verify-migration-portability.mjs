import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const migrationFiles = readdirSync(new URL("../migrations/", import.meta.url))
  .filter((name) => name.endsWith(".sql"));

for (const name of migrationFiles) {
  const sql = readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
  if (sql.includes("\r\n")) {
    throw new Error(`${name} uses CRLF line endings, which remote D1 migrations can misparse when triggers are present; migrations must use LF`);
  }
  if (/SELECT\s+CASE\s+WHEN[\s\S]*?RAISE\s*\(/i.test(sql)) {
    throw new Error(`${name} uses SELECT CASE WHEN ... RAISE(), which remote D1 rejects inside triggers; use SELECT RAISE() WHERE instead`);
  }
}

verifyWorkforceCoveragePopulatedUpgrade();
console.log(`Verified ${migrationFiles.length} migrations for remote D1 trigger portability, including populated Workforce coverage upgrade.`);

function verifyWorkforceCoveragePopulatedUpgrade() {
  const db = new DatabaseSync(":memory:");
  db.exec(`
    CREATE TABLE access_users(id TEXT PRIMARY KEY);
    CREATE TABLE workforce_shift_templates(id TEXT PRIMARY KEY,start_local_time TEXT NOT NULL,end_local_time TEXT NOT NULL);
    CREATE TABLE workforce_shift_assignments(id TEXT PRIMARY KEY,staff_member_id TEXT NOT NULL,center_id TEXT NOT NULL,work_date TEXT NOT NULL,shift_template_id TEXT NOT NULL,time_basis TEXT NOT NULL,term_week_id TEXT,status TEXT NOT NULL,assigned_by_user_id TEXT NOT NULL,assigned_at TEXT NOT NULL,cancelled_by_user_id TEXT,cancelled_at TEXT,cancellation_reason TEXT,cancellation_mutation_id TEXT,replaces_assignment_id TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE TRIGGER workforce_shift_assignment_cancel_only BEFORE UPDATE ON workforce_shift_assignments BEGIN
      SELECT RAISE(ABORT,'WORKFORCE_ASSIGNMENT_IMMUTABLE') WHERE NEW.id<>OLD.id OR NEW.staff_member_id<>OLD.staff_member_id OR NEW.center_id<>OLD.center_id OR NEW.work_date<>OLD.work_date OR NEW.shift_template_id<>OLD.shift_template_id OR NEW.term_week_id IS NOT OLD.term_week_id OR NEW.assigned_by_user_id<>OLD.assigned_by_user_id OR NEW.assigned_at<>OLD.assigned_at OR NEW.replaces_assignment_id IS NOT OLD.replaces_assignment_id OR NEW.created_at<>OLD.created_at;
      SELECT RAISE(ABORT,'WORKFORCE_ASSIGNMENT_CANCEL_ONLY') WHERE NOT (OLD.status='ACTIVE' AND NEW.status='CANCELLED' AND NEW.cancelled_by_user_id IS NOT NULL AND NEW.cancelled_at IS NOT NULL AND NEW.cancellation_reason IS NOT NULL AND NEW.cancellation_mutation_id IS NOT NULL);
    END;
    INSERT INTO access_users VALUES('manager');
    INSERT INTO workforce_shift_templates VALUES('shift','17:30','21:00');
    INSERT INTO workforce_shift_assignments VALUES('active','staff-a','center','2026-10-06','shift','TEACHING_SESSIONS',NULL,'ACTIVE','manager','2026-01-01T00:00:00.000Z',NULL,NULL,NULL,NULL,NULL,'2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z');
    INSERT INTO workforce_shift_assignments VALUES('cancelled','staff-b','center','2026-10-06','shift','TEACHING_SESSIONS',NULL,'CANCELLED','manager','2026-01-01T00:00:00.000Z','manager','2026-01-02T00:00:00.000Z','cancelled','mutation',NULL,'2026-01-01T00:00:00.000Z','2026-01-02T00:00:00.000Z');
  `);
  db.exec(readFileSync(new URL("../migrations/0107_workforce_shift_assignment_coverage.sql", import.meta.url),"utf8"));
  const rows=db.prepare("SELECT id,coverage_mode FROM workforce_shift_assignments ORDER BY id").all();
  if(rows.length!==2||rows.some(row=>row.coverage_mode!=="CLASSROOM_TIME")) throw new Error("0107 populated TEACHING_SESSIONS backfill failed");
  let restored=false; try{db.exec("UPDATE workforce_shift_assignments SET updated_at='2026-02-01T00:00:00.000Z' WHERE id='active'");}catch(error){restored=String(error).includes("WORKFORCE_ASSIGNMENT_CANCEL_ONLY");}
  if(!restored) throw new Error("0107 did not restore workforce_shift_assignment_cancel_only");
  db.close();
}
