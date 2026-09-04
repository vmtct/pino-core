import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const roots = [
  ["src/modules/access-control", ["modules/workforce/infrastructure", "workforce_staff_members"]],
  ["src/modules/workforce", ["modules/access-control/infrastructure", "access_users", "legacy_id_mappings", "notion", "Notion", "workforce-scheduling"]],
  ["src/modules/operating-cycle", [
    "modules/center/infrastructure",
    "modules/workforce",
    "legacy_id_mappings",
    "notion",
    "Notion",
  ]],
  ["src/modules/acquisition", [
    "modules/identity/",
    "modules/membership/",
    "modules/delivery/",
    "modules/open-studio/",
    "modules/participation/",
    "modules/toppi/",
    "student_profiles",
    "parent_users",
    "guardian_relationships",
    "house_memberships",
    "subscriptions",
    "enrollments",
    "registrations",
    "bookings",
    "attendance_records",
    "open_studio_",
    "toppi_",
  ]],
  ["src/modules/toppi", [
    "modules/identity/infrastructure",
    "modules/membership",
    "FROM student_profiles",
    "guardian_relationships",
    "subscriptions",
  ]],
];

const failures = [];
for (const [root, forbidden] of roots) {
  for (const file of await files(root)) {
    const source = (await readFile(file, "utf8")).replace(/\\/g, "/");
    for (const pattern of forbidden) if (source.includes(pattern)) failures.push(`${file}: forbidden cross-module persistence reference ${pattern}`);
  }
}

for (const file of await files("migrations")) {
  const source = await readFile(file, "utf8");
  if (/CREATE TRIGGER[\s\S]*?ON access_users[\s\S]*?workforce_staff_members/i.test(source)) failures.push(`${file}: Access trigger queries Workforce persistence`);
  if (/CREATE TRIGGER[\s\S]*?ON workforce_staff_members[\s\S]*?access_users/i.test(source)) failures.push(`${file}: Workforce trigger queries Access persistence`);
  if (file.replace(/\\/g, "/").endsWith("0012_operating_cycle_foundation.sql") && /legacy_id_mappings|notion/i.test(source)) {
    failures.push(`${file}: Operating Cycle foundation depends on legacy/Notion mapping`);
  }
  if (file.replace(/\\/g, "/").endsWith("0013_workforce_shift_operations.sql") && /legacy_id_mappings|notion|timekeeping|coverage_demand|scheduler|optimizer|team_os/i.test(source)) {
    failures.push(`${file}: Workforce Shift Operations migration leaks excluded scope`);
  }
  if (file.replace(/\\/g, "/").endsWith("0014_workforce_timekeeping.sql") && /legacy_id_mappings|notion|rounded_time|payroll|overtime|late|scheduler|optimizer|team_os|ip_address|latitude|longitude/i.test(source)) {
    failures.push(`${file}: Workforce Timekeeping migration leaks excluded scope`);
  }
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
} else {
  console.log("Access/Workforce/Operating Cycle/Acquisition/Toppi persistence boundaries verified.");
}

async function files(root) {
  const result = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) result.push(...await files(path));
    else if (entry.isFile() && (path.endsWith(".ts") || path.endsWith(".sql"))) result.push(path);
  }
  return result;
}
