import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

const roots = [
  ["src/modules/access-control", ["modules/workforce/infrastructure", "workforce_staff_members"]],
  ["src/modules/workforce", ["modules/access-control/infrastructure", "access_users"]],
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
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
} else {
  console.log("Access/Workforce persistence boundaries verified.");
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
