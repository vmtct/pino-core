import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const fixturePath = join(here, "fixtures", "cross-app-staging.sql");
const manifest = JSON.parse(readFileSync(join(here, "fixtures", "cross-app-staging-fixture.json"), "utf8"));
const apply = process.argv.includes("--apply");
const wrangler = join(process.cwd(), "node_modules", "wrangler", "bin", "wrangler.js");

if (manifest.environment !== "staging") throw new Error("fixture manifest must be staging-only");
if (!apply) {
  console.log("Dry verification only. Pass --apply to seed pino-core-staging.");
} else {
  run(["wrangler", "d1", "execute", "pino-core-staging", "--remote", "--file", fixturePath]);
}

const sql = `SELECT
  (SELECT count(*) FROM student_profiles WHERE id='${manifest.studentProfileId}' AND status='ACTIVE') student_count,
  (SELECT count(*) FROM parent_users WHERE id='${manifest.parentUserId}' AND status='ACTIVE') parent_count,
  (SELECT count(*) FROM parent_contact_identifiers WHERE id='${manifest.parentContactIdentifierId}' AND parent_user_id='${manifest.parentUserId}' AND identifier_type='PHONE' AND normalized_value='${manifest.parentPhoneNormalized}' AND retired_at IS NULL) parent_phone_count,
  (SELECT count(*) FROM guardian_relationships WHERE id='${manifest.guardianRelationshipId}' AND status='ACTIVE') relationship_count,
  (SELECT count(*) FROM subscriptions WHERE id='${manifest.subscriptionId}' AND lifecycle='ACTIVE') subscription_count,
  (SELECT count(*) FROM student_repertoire_progress WHERE id='${manifest.repertoireProgressId}' AND status='ACTIVE') progress_count,
  (SELECT count(*) FROM piano_milestone_achievements WHERE student_repertoire_progress_id='${manifest.repertoireProgressId}' AND voided_at IS NULL) achievement_count;`;
const output = run(["wrangler", "d1", "execute", "pino-core-staging", "--remote", "--command", sql]);
const row = firstRow(output);

for (const key of ["student_count", "parent_count", "parent_phone_count", "relationship_count", "subscription_count", "progress_count"]) {
  if (Number(row[key]) !== 1) throw new Error(`cross-app staging fixture invalid: ${key}=${row[key]}`);
}
if (Number(row.achievement_count) !== manifest.achievedMilestoneCount) {
  throw new Error(`cross-app staging fixture invalid: achievement_count=${row.achievement_count}`);
}

console.log(JSON.stringify({
  ok: true,
  database: "pino-core-staging",
  studentProfileId: manifest.studentProfileId,
  parentUserId: manifest.parentUserId,
  parentPhone: manifest.parentPhone,
  piano: {
    currentItem: manifest.pianoItemTitle,
    achievedMilestoneCount: manifest.achievedMilestoneCount,
    totalMilestoneCount: manifest.totalMilestoneCount,
  },
}, null, 2));

function run(args) {
  const [command, ...rest] = args;
  if (command !== "wrangler") throw new Error(`Unsupported command: ${command}`);
  return execFileSync(process.execPath, [wrangler, ...rest], { cwd: root, encoding: "utf8", env: process.env, stdio: ["ignore", "pipe", "inherit"],  });
}

function firstRow(raw) {
  const start = raw.indexOf("[");
  if (start < 0) throw new Error(`Wrangler did not return JSON: ${raw}`);
  const parsed = JSON.parse(raw.slice(start));
  const row = parsed?.[0]?.results?.[0];
  if (!row) throw new Error(`Wrangler returned no verification row: ${raw}`);
  return row;
}
