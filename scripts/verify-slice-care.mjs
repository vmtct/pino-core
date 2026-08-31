import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(root, "docs/features/care/project-registry.json"), "utf8"));
const errors = [];
const codes = new Set();
const names = new Set();
const allowedDomains = new Set(["TOPPI", "PINER_SPACE", "PINORIA", "WORKFORCE", "PLATFORM"]);

if (config.schemaVersion !== 1) errors.push("project registry schemaVersion must be 1");
if (config.careRepository !== "vmtct/pino-core") errors.push("careRepository must remain canonical pino-core");
if (!Number.isInteger(config.defaultLeaseHours) || config.defaultLeaseHours < 1 || config.defaultLeaseHours > 72) errors.push("defaultLeaseHours must be 1..72");
if (Number.isNaN(new Date(config.prProjectCodeRequiredAfter).getTime())) errors.push("prProjectCodeRequiredAfter must be a valid timestamp");

for (const project of config.projects ?? []) {
  if (!/^PRJ-[A-Z0-9-]+$/.test(project.projectCode ?? "")) errors.push(`invalid Project-Code ${project.projectCode}`);
  if (codes.has(project.projectCode)) errors.push(`duplicate Project-Code ${project.projectCode}`);
  if (names.has(project.projectName)) errors.push(`duplicate projectName ${project.projectName}`);
  if (!allowedDomains.has(project.homeDomain)) errors.push(`invalid homeDomain ${project.homeDomain}`);
  codes.add(project.projectCode);
  names.add(project.projectName);
}

for (const required of ["PRJ-TPP", "PRJ-PSP", "PRJ-PNR", "PRJ-WFM", "PRJ-PLT"]) {
  if (!codes.has(required)) errors.push(`missing required Project-Code ${required}`);
}
if (errors.length) {
  for (const error of errors) console.error(`slice-care: ${error}`);
  process.exit(1);
}

console.log(`Slice care registry verified: ${codes.size} ChatGPT Project identities.`);
