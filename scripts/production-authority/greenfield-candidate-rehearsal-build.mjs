import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import { buildCandidateRehearsalRequest } from "./greenfield-candidate-rehearsal-admission.mjs";

const { plan } = buildCandidateRehearsalRequest(process.env.GITHUB_SHA);
const out = join(process.env.RUNNER_TEMP, "candidate-rehearsal-bundles");
const sources = join(process.env.RUNNER_TEMP, "candidate-rehearsal-sources");
const inputs = { core: process.cwd(), team: join(sources, "team"), evaluator: join(sources, "evaluator") };
const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8" });
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
function verifySources() {
  for (const [name, cwd] of Object.entries(inputs)) {
    if (git(cwd, ["rev-parse", "HEAD"]).trim() !== plan[name + "Sha"] ||
      git(cwd, ["status", "--porcelain"]).length !== 0) throw Error("CANDIDATE_REHEARSAL_SOURCE_DRIFT");
  }
}

verifySources();
await mkdir(out);
for (const [label, entry] of [
  ["core", join(inputs.core, "ops", "greenfield-candidate-rehearsal-worker.ts")],
  ["evaluator", join(inputs.evaluator, "src", "index.ts")],
]) {
  await build({ entryPoints: [entry], outfile: join(out, label + ".mjs"), bundle: true,
    format: "esm", platform: "node", target: "es2022", external: ["cloudflare:*", "workerd:*"] });
}
const teamConfig = join(out, "team-dry-run.json");
await writeFile(teamConfig, JSON.stringify({
  name: "pap1017-team-runner-bundle", main: join(inputs.team, "worker.ho-production.mjs"),
  compatibility_date: "2026-08-11", compatibility_flags: ["nodejs_compat"],
  workers_dev: false, preview_urls: false,
}));
const teamNpm = (...args) => execFileSync("npm", ["exec", "--offline", "--", ...args], { cwd: inputs.team, stdio: "inherit" });
teamNpm("opennextjs-cloudflare", "build");
const dryRun = join(out, "team-dry-run");
teamNpm("wrangler", "deploy", "--dry-run", "--config", teamConfig, "--outdir", dryRun);
await copyFile(join(dryRun, "worker.ho-production.js"), join(out, "team.mjs"));

verifySources();
const manifest = {};
for (const [label, checkout] of Object.entries(inputs)) {
  manifest[label] = { sha: plan[label + "Sha"], lockSha256: digest(await readFile(join(checkout, "package-lock.json"))),
    sha256: digest(await readFile(join(out, label + ".mjs"))) };
}
await writeFile(join(out, "manifest.json"), JSON.stringify(manifest) + "\n");
