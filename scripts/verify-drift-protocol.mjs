import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  contractsForPath,
  loadDriftProtocol,
  validateDriftProtocol,
} from "./lib/drift-protocol.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = parseArgs(process.argv.slice(2));
const registry = JSON.parse(readFileSync(resolve(root, "docs/features/feature-registry.json"), "utf8"));
const domains = [...new Set((registry.features ?? []).map((feature) => feature.domain))];
const protocol = loadDriftProtocol(root);
const errors = validateDriftProtocol(protocol, domains);
const repoName = detectRepoName(git(["remote", "get-url", "origin"], { optional: true })) ?? "pino-core";

if (errors.length) fail(errors);

const baseRef = args.base ?? process.env.PINO_DRIFT_BASE_SHA ?? (process.env.GITHUB_BASE_REF ? `origin/${process.env.GITHUB_BASE_REF}` : null);
if (!baseRef) {
  console.log(`PINO drift protocol verified: ${protocol.epochs.contracts.length} contract epoch(s), config only.`);
  process.exit(0);
}

if (!git(["rev-parse", "--verify", `${baseRef}^{commit}`], { optional: true })) {
  fail([`base ref is unavailable: ${baseRef}`]);
}

const changedPaths = [...new Set([
  ...splitLines(git(["diff", "--name-only", `${baseRef}...HEAD`])),
  ...splitLines(git(["diff", "HEAD", "--name-only"], { optional: true })),
  ...splitLines(git(["ls-files", "--others", "--exclude-standard"], { optional: true })),
])].sort();
const baseEpochText = gitShowFile(baseRef, ".pino/contract-epochs.json", { optional: true });
if (!baseEpochText) {
  console.log(`PINO drift protocol verified: bootstrap against ${baseRef}; ${changedPaths.length} changed path(s).`);
  process.exit(0);
}

const baseEpochs = JSON.parse(baseEpochText);
const baseById = new Map((baseEpochs.contracts ?? []).map((contract) => [contract.id, contract]));
const currentById = new Map((protocol.epochs.contracts ?? []).map((contract) => [contract.id, contract]));
const touchedContracts = new Set();

for (const file of changedPaths) {
  for (const id of contractsForPath(repoName, file, protocol.epochs)) touchedContracts.add(id);
  for (const id of contractsForPath(repoName, file, baseEpochs)) touchedContracts.add(id);
}

for (const [id, before] of baseById) {
  if (!currentById.has(id)) errors.push(`${id}: contract bundle was removed; deprecate it explicitly instead of deleting epoch history`);
}

for (const [id, current] of currentById) {
  const before = baseById.get(id);
  if (!before) continue;
  if (current.epoch < before.epoch) errors.push(`${id}: epoch regressed ${before.epoch} -> ${current.epoch}`);
  if (contractDefinitionChanged(before, current) && current.epoch <= before.epoch) {
    errors.push(`${id}: contract definition changed but epoch did not increase (${before.epoch} -> ${current.epoch})`);
  }
}

for (const id of touchedContracts) {
  const current = currentById.get(id);
  const before = baseById.get(id);
  if (!before) continue;
  if (current.epoch <= before.epoch) {
    errors.push(`${id}: contract paths changed but epoch did not increase (${before.epoch} -> ${current.epoch})`);
  }
}

if (errors.length) fail(errors);
console.log(
  `PINO drift protocol verified against ${baseRef}: ${changedPaths.length} changed path(s), ` +
  `${touchedContracts.size} contract bundle(s) touched.`,
);

function contractDefinitionChanged(before, current) {
  const normalize = (contract) => JSON.stringify({
    domains: [...(contract.domains ?? [])].sort(),
    paths: [...(contract.paths ?? [])]
      .map((item) => ({ repo: item.repo, prefix: item.prefix }))
      .sort((left, right) => `${left.repo}:${left.prefix}`.localeCompare(`${right.repo}:${right.prefix}`)),
  });
  return normalize(before) !== normalize(current);
}

function git(parts, { optional = false } = {}) {
  try {
    return execFileSync("git", ["-C", root, ...parts], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (error) {
    if (optional) return null;
    throw error;
  }
}

function gitShowFile(ref, path, { optional = false } = {}) {
  const value = git(["show", `${ref}:${path}`], { optional });
  if (value === null) return null;
  return value;
}

function detectRepoName(remote) {
  if (!remote) return null;
  const match = remote.replace(/\.git$/, "").match(/([^/:]+)$/);
  return match?.[1] ?? null;
}

function splitLines(value) {
  return String(value ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

function parseArgs(values) {
  const parsed = {};
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (value === "--base") parsed.base = values[++index];
    else fail([`unknown argument ${value}`]);
  }
  return parsed;
}

function fail(messages) {
  console.error("PINO drift protocol verification failed:\n");
  for (const message of messages) console.error(`- ${message}`);
  process.exit(1);
}
