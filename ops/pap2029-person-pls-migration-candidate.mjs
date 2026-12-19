// PAP-2470/PAP-2029: offline assembly only. No ordinal, database connection or activation.
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {rehearsalBundle} from "./pap2029-person-pls-schema-bundle-candidate.mjs";
const sha=value=>createHash("sha256").update(value).digest("hex");
const read=name=>{
 const bytes=readFileSync(new URL(name,import.meta.url));
 return {name,sha256:sha(bytes),sql:bytes.toString("utf8")};
};
export function migrationCandidate(){
 const schema=rehearsalBundle();
 const fence=read("pap2029-person-pls-cutover-fence-candidate.sql");
 const activation=read("pap2029-person-pls-empty-activation-candidate.sql");
 const projection=read("pap2029-person-pls-source-projection.sql");
 const sql=[schema.sql,fence.sql,activation.sql,"CREATE VIEW candidate_legacy_pls_source_projection AS "+projection.sql.trim().replace(/;$/,"")+";"].join("\n").replace(/\r\n/g,"\n")+"\n";
 if(sql.includes("\r")||/SELECT\s+CASE\s+WHEN[\s\S]*?RAISE\s*\(/i.test(sql))throw Error("PLS_MIGRATION_PORTABILITY");
 return {sql,sha256:sha(sql),manifest:[...schema.manifest,...[fence,activation,projection].map(({name,sha256})=>({name,sha256}))]};
}
