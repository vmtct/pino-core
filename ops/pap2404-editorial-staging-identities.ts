/** PAP-2404/PAP-1746: guarded, manual Staging exact-two identity admission only. */
import {fileURLToPath} from "node:url";
import {resolve} from "node:path";
import {createD1RestDatabase} from "./d1-rest-database";
import {rehearseEditorialIdentityAdmission} from "./pap2404-editorial-identity-rehearsal";
import {PERMISSION_REGISTRY} from "../src/modules/access-control/domain/permission-registry";

const ADMISSION="RECONCILE_PAP2404_STAGING_EXACT_TWO_FOUNDER_EDITORIAL_IDENTITIES_ONLY";
export function validateEditorialAdmissionEnvironment(env:NodeJS.ProcessEnv){
  if(env.PAP2404_STAGING_PERMISSION_ADMISSION!==ADMISSION||env.PINO_TARGET_ENV!=="staging"||
    env.GITHUB_ACTIONS!=="true"||env.GITHUB_ACTOR!=="vmtct"||env.GITHUB_TRIGGERING_ACTOR!=="vmtct"||
    env.GITHUB_REF!=="refs/heads/main"||env.GITHUB_REPOSITORY!=="vmtct/pino-core"||
    !/^[a-f0-9]{40}$/.test(env.CORE_SHA??"")||!env.CLOUDFLARE_API_TOKEN?.trim()){
    throw new Error("PAP2404_GUARDED_STAGING_ADMISSION_REQUIRED");
  }
  return {sha:env.CORE_SHA!,token:env.CLOUDFLARE_API_TOKEN.trim()};
}
async function run(){
  const {sha,token}=validateEditorialAdmissionEnvironment(process.env);
  const db=createD1RestDatabase({accountId:"952c3c8a236f8e4cbcf6ee10b86ad70c",databaseId:"a1eb92f1-66b8-4f03-a01b-73dfec1480f4",token});
  const result=await rehearseEditorialIdentityAdmission(db,PERMISSION_REGISTRY,"staging",sha);
  console.log(JSON.stringify({...result,outcome:"PASS",jiraTask:"PAP-2404",epic:"PAP-1746",sourceSha:sha,productionMutation:false}));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  run().catch(()=>{
    console.error(JSON.stringify({task:"PAP-2404",outcome:"FAIL_SAFE_OR_READBACK_UNVERIFIED",instruction:"Inspect Staging D1 identities/revision/audit before retry; never infer rollback."}));
    process.exitCode=1;
  });
}
