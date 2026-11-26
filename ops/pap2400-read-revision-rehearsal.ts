/** PAP-2400 — use the canonical numbered migration in local Workers tests. */
import path from "node:path";
import {readD1Migrations} from "@cloudflare/vitest-pool-workers";
export async function readPostRevisionRehearsal(){
 const migrations=await readD1Migrations(path.join(import.meta.dirname,"../migrations"));
 const migration=migrations.find(m=>m.name==="0211_piner_post_editorial_lifecycle.sql");
 if(!migration)throw Error("Canonical Editorial migration missing");
 return migration;
}