#!/usr/bin/env node
/**
 * PAP-969: replay pinned migrations with existing synthetic cross-app fixture
 * on an isolated in-memory SQLite database. NO Cloudflare credentials or writes.
 */
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function runSyntheticMigrationRehearsal({ migrations, fixtureSql, fixtureAfter = 116 }) {
  if (!Array.isArray(migrations) || migrations.length === 0 ||
      !migrations.every(m => /^\d{4}_.+\.sql$/.test(m.name) && typeof m.sql === "string") ||
      new Set(migrations.map(m => m.name)).size !== migrations.length) {
    throw new Error("PINNED_MIGRATION_SET_INVALID");
  }
  if (typeof fixtureSql !== "string" || !fixtureSql.trim()) {
    throw new Error("SYNTHETIC_FIXTURE_UNAVAILABLE");
  }
  const list = [...migrations].sort((a,b)=>a.name.localeCompare(b.name));
  const db = new DatabaseSync(":memory:");
  const checkpoints = [];
  let applied = 0, injected = false, failure = null;
  try {
    for (const migration of list) {
      const number = Number(migration.name.slice(0,4));
      try {
        db.exec(migration.sql);
        applied += 1;
        if (!injected && number === fixtureAfter) {
          db.exec(fixtureSql);
          injected = true;
        }
        if (number >= fixtureAfter) {
          const violationCount = db.prepare("PRAGMA foreign_key_check").all().length;
          if (violationCount > 0) throw new Error("FOREIGN_KEY_VIOLATION_COUNT_" + violationCount);
          if ([116,119,129,136,139].includes(number)) {
            checkpoints.push({migration:migration.name,applied,foreignKeyViolations:violationCount});
          }
        }
      } catch (error) {
        failure = {migration:migration.name,code:String(error.message).slice(0,120)};
        break;
      }
    }
    if (!injected && !failure) failure = {migration:null,code:"FIXTURE_CHECKPOINT_MISSING"};
    let fixtureTruth = null;
    if (!failure) {
      // Synthetic fixture was inserted at migration 0116; later migrations
      // may rebuild tables. Assert canonical parent/student/subscription truth
      // survived, rather than trusting FK checks on now-empty tables.
      fixtureTruth = {
        student: db.prepare("SELECT count(*) AS n FROM student_profiles WHERE id='019d2000-0001-7000-8000-000000000001'").get().n,
        parent: db.prepare("SELECT count(*) AS n FROM parent_users WHERE id='019d2000-0002-7000-8000-000000000001'").get().n,
        guardian: db.prepare("SELECT count(*) AS n FROM guardian_relationships WHERE id='019d2000-0003-7000-8000-000000000001'").get().n,
        subscription: db.prepare("SELECT count(*) AS n FROM subscriptions WHERE id='019d2000-0008-7000-8000-000000000001' AND lifecycle='ACTIVE'").get().n
      };
      if (Object.values(fixtureTruth).some(n => n !== 1)) {
        failure = {migration:null,code:"SYNTHETIC_ROW_SURVIVAL_MISMATCH"};
      }
    }
    return {
      status: failure ? "HOLD_SYNTHETIC_SQLITE" : "PASS_DISPOSABLE_SQLITE_ONLY",
      applied, sourceMigrations:list.length, checkpoints, fixtureTruth, failure,
      limitations:["NOT_CLOUDFLARE_D1","NOT_REAL_STAGING_DATA","NO_LIVE_BACKUP_RESTORE_PROOF"],
      stagingMutation:false, productionMutation:false, migrationAuthorized:false
    };
  } finally { db.close() }
}

function git(repo, ...args) {
  return execFileSync("git",["-C",repo,...args],{
    encoding:"utf8",maxBuffer:64*1024*1024,timeout:45000
  });
}

function cli() {
  const args=process.argv.slice(2);
  const repoIndex=args.indexOf("--repo");
  const shaIndex=args.indexOf("--sha");
  if (repoIndex<0 || shaIndex<0 || !args[repoIndex+1] ||
      !/^[a-f0-9]{40}$/i.test(args[shaIndex+1] || "")) {
    throw Error("USAGE: --repo <local git source> --sha <40-hex pinned source SHA>");
  }
  const repo=resolve(args[repoIndex+1]), sha=args[shaIndex+1].toLowerCase();
  if (git(repo,"rev-parse",sha).trim()!==sha) throw Error("SOURCE_SHA_UNVERIFIABLE");
  const names=git(repo,"ls-tree","-r","--name-only",sha,"migrations")
    .trim().split(/\r?\n/).filter(s=>/^migrations\/\d{4}_.+\.sql$/.test(s));
  const migrations=names.map(path=>({
    name:path.split("/").at(-1),sql:git(repo,"show",sha+":"+path)
  }));
  const fixture=git(repo,"show",sha+":ops/fixtures/cross-app-staging.sql");
  const result=runSyntheticMigrationRehearsal({migrations,fixtureSql:fixture});
  process.stdout.write(JSON.stringify({sourceSha:sha,...result},null,2)+"\n");
  if(result.status!=="PASS_DISPOSABLE_SQLITE_ONLY")process.exitCode=2;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{cli()}catch(e){process.stderr.write("PAP969_REHEARSAL_FAILED:"+String(e.message).slice(0,140)+"\n");process.exitCode=1}
}
