/** PAP-1574: guarded Staging mode fence. No grant, activation, deployment or
 * D1 write authority. Only a protected exact-main release may use this proof. */
import assert from "node:assert/strict";
import {assertTeamStaffRecoveryMail} from "./pap2931-staff-recovery-mail-metadata.mjs";
import {readFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
const ACCOUNT="952c3c8a236f8e4cbcf6ee10b86ad70c",CORE="pino-core-staging",TEAM="pino-team-os-staging",DB="a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const MODE="GUEST_HOUSE_VISIT_MODE",TMODE="TOS_GUEST_HOUSE_MODE",PIN="TOS_GUEST_HOUSE_CORE_VERSION_ID";
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,sha=/^[0-9a-f]{40}$/,run=/^[1-9][0-9]*$/;
export function readGuestStagingMode(c){
 assert.ok(c?.keep_vars===true&&c.vars?.APP_ENV==="development"&&c.env?.staging?.name===CORE&&c.env.staging.vars?.APP_ENV==="staging"&&c.env?.production?.name==="pino-core"&&c.env.production.vars?.APP_ENV==="production","Wrong Core environment");
 for(const [name,e] of [["development",c],...Object.entries(c.env)])if(name!=="staging")assert.ok(!Object.hasOwn(e.vars??{},MODE),"Guest staging-only");
 const db=c.env.staging.d1_databases?.filter(x=>x.binding==="DB");
 assert.ok(db?.length===1&&db[0].database_id===DB&&db[0].database_name===CORE&&!(c.env.production.d1_databases??[]).some(x=>x.database_id===DB),"Wrong isolated DB");
 const v=c.env.staging.vars;
 if(!Object.hasOwn(v,MODE))return "ABSENT";
 assert.ok(["GUEST_V1","HOLD"].includes(v[MODE]),"Invalid Guest mode");return v[MODE];
}
function serving(e,id){
 const a=e?.deployments?.result?.deployments?.[0],v=a?.versions,b=e?.version?.result?.resources?.bindings;
 assert.ok(uuid.test(id??"")&&e?.deployments?.success===true&&v?.length===1&&v[0].version_id===id&&v[0].percentage===100&&e?.version?.success===true&&e.version.result.id===id&&Array.isArray(b)&&b.every(x=>typeof x?.name==="string"&&typeof x.type==="string")&&new Set(b.map(x=>x.name)).size===b.length,"Ambiguous provider evidence");
 return {b:new Map(b.map(x=>[x.name,x])),annotation:a.annotations?.["workers/message"]};
}
function text(b,k,value){assert.ok(b.get(k)?.type==="plain_text"&&b.get(k).text===value,"Invalid "+k);}
function core(e,id){
 const {b,annotation}=serving(e,id);text(b,"APP_ENV","staging");assert.ok(b.get("DB")?.type==="d1"&&b.get("DB").id===DB&&b.get("STAFF_PASSWORD_PEPPER")?.type==="secret_text","Invalid Core Staging supplier");
 assert.ok([...b.values()].every(x=>x.type!=="send_email"&&!(/G4|ONE_NUMBER|AUTH_TEST|TEST_MODE/i.test(x.name)&&x.type==="plain_text"&&x.text==="true")),"Unsafe Core supplier");
 const mode=b.has(MODE)?b.get(MODE).text:"ABSENT";assert.ok(["ABSENT","GUEST_V1","HOLD"].includes(mode)&&(!b.has(MODE)||b.get(MODE).type==="plain_text"&&mode!=="ABSENT"),"Invalid served Guest mode");
 return {mode,annotation};
}
function team(e,id,initial){
 const {b,annotation}=serving(e,id);assert.ok(/^team-cd-guarded staging sha=[0-9a-f]{40} run=[1-9][0-9]*$/.test(annotation??""),"Guarded Team provenance required");
 text(b,"APP_ENV","staging");text(b,"BO_UI_ONLY","enabled");
 for(const [name,entrypoint] of [["PINO_TOS_LEARNING_CORE","TosLearningControlPlane"],["PINO_STAFF_PASSWORD_CORE","StaffPasswordControlPlane"]]){const x=b.get(name);assert.ok(x?.type==="service"&&x.service===CORE&&x.entrypoint===entrypoint,"Invalid private Guest supplier");}
 assertTeamStaffRecoveryMail(b);
 assert.ok([...b.values()].every(x=>!/BYPASS|INGRESS/i.test(x.name)&&(x.type!=="service"||x.service===CORE))&&!b.has(MODE),"Unsafe Team metadata");
 if(initial||!b.has(TMODE)){assert.ok(!b.has(TMODE)&&!b.has(PIN),"Initial Guest activation requires dormant Team");}
 else{ text(b,TMODE,"GUEST_V1");assert.ok(b.get(PIN)?.type==="plain_text"&&uuid.test(b.get(PIN).text),"Missing Team activation pin");}
}
export function assertGuestCdPre({config,previousVersionId,coreEvidence,teamEvidence,expectedTeamVersionId}){
 const to=readGuestStagingMode(config),p=core(coreEvidence,previousVersionId),from=p.mode;
 if(to==="ABSENT")assert.equal(from,"ABSENT","keep_vars: explicit HOLD required");
 if(from==="HOLD")assert.equal(to,"HOLD","Explicit HOLD must not automatically reactivate");
 const initial=from==="ABSENT"&&to==="GUEST_V1";
 let teamVersionId=null;
 if(to==="GUEST_V1"){
  assert.ok(/^staging sha=[0-9a-f]{40} run=[1-9][0-9]*$/.test(p.annotation??""),"Guarded Core provenance required");
  teamVersionId=teamEvidence?.deployments?.result?.deployments?.[0]?.versions?.[0]?.version_id;
  team(teamEvidence,teamVersionId,initial);
  if(expectedTeamVersionId!==undefined)assert.equal(teamVersionId,expectedTeamVersionId,"Team supplier changed");
 }
 return {from,to,initial,teamVersionId,previousVersionId,authorization:"NOT_EVALUATED"};
}
export function assertGuestCdPost({config,coreEvidence,versionId,sourceSha,runId}){
 assert.ok(sha.test(sourceSha??"")&&run.test(runId??""),"Invalid CD identity");
 const v=core(coreEvidence,versionId);assert.equal(v.annotation,"staging sha="+sourceSha+" run="+runId,"Serving provenance drift");assert.equal(v.mode,readGuestStagingMode(config),"Serving Guest mode drift");
 return {mode:v.mode,versionId,authorization:"NOT_EVALUATED"};
}
// Fixed synthetic Staging cohort only; count-only SELECT, never a business writer.
export const guestQaSql="WITH c AS (SELECT id FROM centers WHERE center_key='can-tho' AND status='active'), t AS (SELECT u.id FROM access_users u JOIN workforce_staff_members s ON s.id=u.staff_member_id WHERE lower(s.email)='staff@cantho.com' AND s.status='active' AND u.status='active'), r AS (SELECT id FROM access_roles WHERE role_key='pap1574-guest-house-cantho-qa-staging' AND role_type='custom' AND status='active'), a AS (SELECT a.id FROM access_role_assignments a JOIN r ON r.id=a.role_id JOIN t ON t.id=a.user_id JOIN c ON c.id=a.scope_id WHERE a.status='active' AND a.scope_type='CENTER' AND a.effective_until IS NULL AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')), p AS (SELECT id FROM access_permissions WHERE surface_applicability='TOS' AND allowed_scopes_json='[\"CENTER\"]' AND contextual_policy IS NULL AND ((permission_key='pinoria.guest_house_visit.view' AND access_kind='read') OR (permission_key='pinoria.guest_house_visit.manage' AND access_kind='mutation'))), g AS (SELECT g.id,g.person_id,g.created_by_user_id FROM mytime_guest_profiles g JOIN persons x ON x.id=g.person_id JOIN c ON c.id=g.center_id WHERE g.category='ADULT' AND g.guardian_parent_user_id IS NULL AND g.guardian_relationship IS NULL AND g.version=1 AND x.version=1 AND x.full_name='QA PAP1574 Guest 20261201' AND x.mobile='+12025550157' AND g.email='qa-pap1574-20261201@example.invalid') SELECT (SELECT count(*) FROM c) centers,(SELECT count(*) FROM t) staff,(SELECT count(*) FROM r) roles,(SELECT count(*) FROM p) identities,(SELECT count(*) FROM access_role_permissions rp JOIN r ON r.id=rp.role_id JOIN p ON p.id=rp.permission_id) exact_grants,(SELECT count(*) FROM access_role_permissions rp JOIN r ON r.id=rp.role_id) role_grants,(SELECT count(*) FROM access_role_permissions rp JOIN p ON p.id=rp.permission_id) all_guest_grants,(SELECT count(*) FROM a) exact_assignment,(SELECT count(*) FROM access_role_assignments x JOIN r ON r.id=x.role_id WHERE x.status='active') role_assignments,(SELECT count(*) FROM g) fixtures,(SELECT count(*) FROM mytime_guest_receipts x JOIN g ON g.id=x.guest_id AND g.created_by_user_id=x.actor_id JOIN c ON c.id=x.center_id WHERE x.action='CREATE' AND x.committed_version=1) guest_receipts,(SELECT count(*) FROM audit_events e JOIN g ON g.id=e.subject_id AND g.created_by_user_id=e.actor_id WHERE e.action='identity.mytime_guest_created' AND e.outcome='succeeded' AND e.environment='staging') guest_audits,(SELECT count(*) FROM audit_events e JOIN a ON a.id=e.subject_id WHERE e.action='ACCESS_ROLE_ASSIGNED' AND e.environment='staging' AND e.outcome='succeeded') assignment_audits,(SELECT count(*) FROM d1_migrations WHERE name='0218_pinoria_guest_house_visit.sql') migration";
const expectedQa={centers:1,staff:1,roles:1,identities:2,exact_grants:2,role_grants:2,all_guest_grants:2,exact_assignment:1,role_assignments:1,fixtures:1,guest_receipts:1,guest_audits:1,assignment_audits:1,migration:1};
export function assertGuestQaReceipt(receipt){
 assert.ok(Array.isArray(receipt)&&receipt.length===1&&receipt[0]?.success===true&&Array.isArray(receipt[0].results)&&receipt[0].results.length===1,"Missing QA receipt");
 assert.deepEqual(receipt[0].results[0],expectedQa,"Guest initial scoped QA admission incomplete");
 return {initialQa:"PASS",authorization:"NOT_EVALUATED"};
}
async function fetchEvidence(worker,id,token){
 assert.ok([CORE,TEAM].includes(worker));
 const base="https://api.cloudflare.com/client/v4/accounts/"+ACCOUNT+"/workers/scripts/"+worker;
 const get=async p=>{const r=await fetch(base+p,{method:"GET",headers:{authorization:"Bearer "+token},redirect:"error",signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error("Provider metadata unavailable");return r.json();};
 const deployments=await get("/deployments?per_page=5"),actual=deployments?.result?.deployments?.[0]?.versions?.[0]?.version_id;
 const versionId=id??actual;assert.ok(uuid.test(versionId??""));return {deployments,version:await get("/versions/"+versionId)};
}
async function main(){
 const [phase,id,expectedTeam,...extra]=process.argv.slice(2);assert.ok(!extra.length);
 if(phase==="qa-sql"){assert.ok(id===undefined&&expectedTeam===undefined);console.log(guestQaSql);return;}
 if(phase==="qa"){assert.equal(id,"guest-initial-qa.json");assert.ok(expectedTeam===undefined);console.log(JSON.stringify(assertGuestQaReceipt(JSON.parse(readFileSync(id,"utf8")))));return;}
 assert.ok(["pre","post"].includes(phase)&&uuid.test(id??"")&&(expectedTeam===undefined||uuid.test(expectedTeam)));
 assert.equal(process.env.CF_ACCOUNT_ID,ACCOUNT);assert.equal(process.env.CORE_STAGING_WORKER,CORE);
 const token=process.env.CLOUDFLARE_API_TOKEN;assert.ok(token);
 const config=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8")),coreEvidence=await fetchEvidence(CORE,id,token);
 const value=phase==="pre"?assertGuestCdPre({config,previousVersionId:id,coreEvidence,...(readGuestStagingMode(config)==="GUEST_V1"?{teamEvidence:await fetchEvidence(TEAM,undefined,token),expectedTeamVersionId:expectedTeam}:{})}):assertGuestCdPost({config,coreEvidence,versionId:id,sourceSha:process.env.CORE_SHA,runId:process.env.GITHUB_RUN_ID});
 console.log(JSON.stringify(value));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(()=>{console.error("GUEST_CD_MODE_FENCE_HOLD: exact source, provider or initial QA proof failed");process.exitCode=1;});
