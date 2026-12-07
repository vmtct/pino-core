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
const [phase, ...extra] = process.argv.slice(2);
if (extra.length || (phase && phase !== "--prepare-team")) {
  throw Error("CANDIDATE_REHEARSAL_BUILD_PHASE_INVALID");
}
if (phase === "--prepare-team") {
  await prepareTeam();
} else {
  await buildBundles();
}

async function prepareTeam() {
  await mkdir(out);
  await writeFile(join(out, "team-dry-run.json"), JSON.stringify({
    name: "pap1017-team-runner-bundle",
    main: join(inputs.team, "worker.ho-production.mjs"),
    compatibility_date: "2026-08-11",
    compatibility_flags: ["nodejs_compat"],
    workers_dev: false,
    preview_urls: false,
  }), { flag: "wx" });
}

async function buildBundles() {
  for (const [label, entry] of [
    ["core", join(inputs.core, "ops", "greenfield-candidate-rehearsal-worker.ts")],
    ["evaluator", join(inputs.evaluator, "src", "index.ts")],
  ]) {
    await build({ entryPoints: [entry], outfile: join(out, label + ".mjs"), bundle: true,
      format: "esm", platform: "node", target: "es2022", external: ["cloudflare:*", "workerd:*"] });
  }
  await copyFile(join(out, "team-dry-run", "worker.ho-production.js"), join(out, "team.mjs"));

  verifySources();
  const manifest = {};
  for (const [label, checkout] of Object.entries(inputs)) {
    manifest[label] = { sha: plan[label + "Sha"], lockSha256: digest(await readFile(join(checkout, "package-lock.json"))),
      sha256: digest(await readFile(join(out, label + ".mjs"))) };
  }
  await writeFile(join(out, "manifest.json"), JSON.stringify(manifest) + "\n", { flag: "wx" });
}
