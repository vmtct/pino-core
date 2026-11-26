/** PAP-2400 — parse the exact unnumbered SQL with the standard local D1 migration parser. */
import {copyFile,mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import path from "node:path";
import {readD1Migrations} from "@cloudflare/vitest-pool-workers";
export async function readPostRevisionRehearsal(){
 const dir=await mkdtemp(path.join(tmpdir(),"pap2400-revision-"));
 try{
  await copyFile(new URL("./pap2400-submission-revision.rehearsal.sql",import.meta.url),path.join(dir,"9999_pap2400_rehearsal.sql"));
  const migrations=await readD1Migrations(dir);
  if(migrations.length!==1||!migrations[0])throw Error("Expected exactly one rehearsal migration");
  return migrations[0];
 }finally{await rm(dir,{recursive:true,force:true});}
}
