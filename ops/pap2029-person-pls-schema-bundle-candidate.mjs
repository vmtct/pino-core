// PAP-2029/PAP-2425: offline ordered schema rehearsal. Never apply to a live database.
// Keep the immutable component bytes, no ordinal allocation or production migration.
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
export const components=Object.freeze([
 "pap2029-person-pls-contract-candidate.sql",
 "pap2029-person-wish-pity-candidate.sql",
 "pap2029-person-wish-native-draw-admission-candidate.sql",
 "pap2029-person-wish-native-settlement-candidate.sql",
 "pap2029-person-wish-native-outcomes-candidate.sql",
 "pap2029-person-wish-native-commit-candidate.sql",
 "pap2029-person-wish-native-replay-candidate.sql",
 "pap2029-person-wish-native-reversal-candidate.sql",
 "pap2029-person-wish-native-reversal-replay-candidate.sql",
 "pap2425-staff-mission-persistence-candidate.sql"
]);
export function rehearsalBundle(){
 const files=components.map(name=>{
  const bytes=readFileSync(new URL(name,import.meta.url));
  return {name,sha256:createHash("sha256").update(bytes).digest("hex"),sql:bytes.toString("utf8")};
 });
 const sql=files.map(f=>f.sql).join("\n");
 return {sql,sha256:createHash("sha256").update(sql,"utf8").digest("hex"),manifest:files.map(({name,sha256})=>({name,sha256}))};
}
