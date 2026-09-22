import { createD1RestDatabase } from "./d1-rest-database";
import { createRequestContext } from "../src/app/request-context";
import { PinoriaHouseService } from "../src/modules/pinoria/application/pinoria-house-service";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";

interface CenterRow { id: string; status: string }
interface BootstrapRow { founder_user_id: string }
interface StudentRow { id: string; display_name: string; status: string }
interface VisitRow { id: string; version: number }
interface PresetRow { id: string }

const ACCOUNT_ID = "952c3c8a236f8e4cbcf6ee10b86ad70c";
const DATABASE_ID = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const CENTER_KEY = "staging-workforce-staff-checkin-probe";
const STUDENT_ID = "019d2000-0003-7000-8000-000000000001";
const STUDENT_NAME = "Staging Pinoria Presence Learner";
const context = createRequestContext("staging");

const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
assert(token, "CLOUDFLARE_API_TOKEN_UNAVAILABLE");
assertSafeMutationWindow();
const db = createD1RestDatabase({ accountId: ACCOUNT_ID, databaseId: DATABASE_ID, token });

const center = await db.prepare(
  `SELECT id,status FROM centers WHERE center_key=?`,
).bind(CENTER_KEY).first<CenterRow>();
assert(center?.status === "active", "PNR_PRESENCE_STAFF_CHECKIN_CENTER_REQUIRED");
const centerId = parseCanonicalId<"center">(center.id);

const bootstrap = await db.prepare(
  `SELECT founder_user_id FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'`,
).first<BootstrapRow>();
assert(bootstrap, "STAGING_FOUNDER_BOOTSTRAP_MISSING");
const actorUserId = parseCanonicalId<"access_user">(bootstrap.founder_user_id);

let student = await db.prepare(
  `SELECT id,display_name,status FROM student_profiles WHERE id=?`,
).bind(STUDENT_ID).first<StudentRow>();
if (!student) {
  const at = new Date().toISOString();
  assertSafeMutationWindow();
  await db.prepare(
    `INSERT INTO student_profiles(id,display_name,birth_year,birth_precision,status,created_at,updated_at,version)
     VALUES(?,?,2012,'YEAR_ONLY','ACTIVE',?,?,1)`,
  ).bind(STUDENT_ID, STUDENT_NAME, at, at).run();
  student = { id: STUDENT_ID, display_name: STUDENT_NAME, status: "ACTIVE" };
}
assert(student.display_name === STUDENT_NAME && student.status === "ACTIVE", "PNR_PRESENCE_STUDENT_DRIFT");
const studentId = parseCanonicalId<"student_profile">(student.id);

const house = new PinoriaHouseService(db);
let visit = await db.prepare(
  `SELECT id,version FROM student_visits WHERE student_profile_id=? AND center_id=? AND checked_out_at IS NULL`,
).bind(studentId, centerId).first<VisitRow>();

if (!visit) {
  const preset = await db.prepare(
    `SELECT id FROM pinoria_character_presets WHERE status='ACTIVE' ORDER BY sort_order,id LIMIT 1`,
  ).first<PresetRow>();
  assert(preset, "PNR_PRESENCE_ACTIVE_PRESET_REQUIRED");
  const generation = Number((await db.prepare(
    `SELECT count(*) count FROM student_visits WHERE student_profile_id=?`,
  ).bind(studentId).first<{count:number}>())?.count ?? 0) + 1;
  const checkedInAt = new Date().toISOString();
  const checked = await house.checkIn(context, {
    studentProfileId: studentId,
    centerId,
    presetId: parseCanonicalId<"pinoria_character_preset">(preset.id),
    checkedInAt,
    actorUserId,
    idempotencyKeyHash: await sha256(`pnr-presence-live:${studentId}:generation:${generation}`),
    requestFingerprint: await sha256(JSON.stringify({ studentId, centerId, checkedInAt, generation })),
  });
  visit = { id: checked.visit.id, version: checked.visit.version };
}

console.log(JSON.stringify({
  status: "PASS",
  journey: "GJ-PNR-PRESENCE-01",
  centerId,
  studentProfileId: studentId,
  visitId: visit.id,
}));

function hcmMinute(): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date()).map(part => [part.type, part.value]));
  return `${parts.hour}:${parts.minute}`;
}
function assertSafeMutationWindow() {
  const minute = hcmMinute();
  assert(!(minute >= "23:30" && minute <= "23:59"), "PNR_PRESENCE_UNSAFE_MUTATION_WINDOW");
}
async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
function assert(value: unknown, code: string): asserts value {
  if (!value) throw new Error(code);
}
