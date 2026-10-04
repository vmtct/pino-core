import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  REQUIRED_PRODUCTION_SECRETS, PRODUCTION_SECRET_WORKFLOW_PATH, operationHash, terminalContext, stepContext,
  parseBootstrapIssue, validateMissingSecretInputs, requireAllSecretNames, requireAllSecretBindings, exactBotEvidenceCount, custodyRefsHash, custodyMaterialHash, validateReleaseBootstrapReference,
  newestExactContext, validateTrustedTerminalPass, assertSoleStatusesWriter, sourceMirrorName, custodyRefName,
  normalizeVersionIds, versionInventoryHash, diffVersionInventory, normalizeRecentVersionWindow, advanceRecentVersionWindow, classifyPendingStepRecovery, validateCanonicalStatusContext, requireTrustedTerminalPromotion,
  secretStepTag, secretStepMessage, parseStepSuccessDescription,
} from "./production-runtime-secret-bootstrap.mjs";

const sha="1700c8ac85b56d0a96c77f820abd14f57ddc0385";
const issueNumber=590;
const custody=REQUIRED_PRODUCTION_SECRETS.map(n=>`${custodyRefName(n)}: vault://prod/${n}`).join("\n");
const bootstrapIssue={repositoryFullName:"vmtct/pino-core",authorLogin:"vmtct",title:"[GPT] Production runtime secret bootstrap",number:issueNumber,body:`CORE_SHA: ${sha}\nCONFIRM: SET_PRODUCTION_RUNTIME_SECRETS\n${custody}`};
const custodyAttestations=Object.fromEntries(REQUIRED_PRODUCTION_SECRETS.map((name,index)=>[name,String(index+1).padStart(32,"0")]));

test("canonical inventory/source/custody mapping is fixed",()=>{
  assert.deepEqual(REQUIRED_PRODUCTION_SECRETS,["PARENT_PIN_PEPPER","STAFF_PIN_PEPPER","STAFF_PASSWORD_PEPPER","PINO_BOOTSTRAP_FOUNDER_EMAIL","PINO_BOOTSTRAP_FOUNDER_PASSWORD","STAFF_REGISTRATION_PII_KEY","PRACTICE_PUBLICATION_HMAC_KEY_V1"]);
  assert.equal(sourceMirrorName("STAFF_PASSWORD_PEPPER"),"PINO_PRODUCTION_SOURCE_STAFF_PASSWORD_PEPPER");
  assert.equal(custodyRefName("STAFF_PASSWORD_PEPPER"),"CUSTODY_REF_STAFF_PASSWORD_PEPPER");
});
test("operation hash and contexts are canonical ASCII and bounded",()=>{
  const hash=operationHash(sha,issueNumber); assert.match(hash,/^[0-9a-f]{64}$/);
  assert.equal(terminalContext(hash).length,78); assert.equal(stepContext(hash,1).length,81);
  assert.match(terminalContext(hash),/^[\x20-\x7e]+$/); assert.throws(()=>stepContext(hash,100),/INVALID_STEP_ORDINAL/);
});
test("bootstrap authorization binds founder/title/exact sha/token and rejects duplicates",()=>{
  assert.equal(parseBootstrapIssue(bootstrapIssue,sha).coreSha,sha);
  for (const patch of [{authorLogin:"other"},{title:"wrong"},{repositoryFullName:"vmtct/other"}]) assert.throws(()=>parseBootstrapIssue({...bootstrapIssue,...patch},sha));
  assert.throws(()=>parseBootstrapIssue({...bootstrapIssue,body:`${bootstrapIssue.body}\nCORE_SHA: ${sha}`},sha),/INVALID_CORE_SHA/);
  assert.throws(()=>parseBootstrapIssue({...bootstrapIssue,body:bootstrapIssue.body.replace("CONFIRM: SET_PRODUCTION_RUNTIME_SECRETS","")},sha),/INVALID_CONFIRMATION/);
});
test("only missing names require externally-custodied source mirrors",()=>{
  const parsed=parseBootstrapIssue(bootstrapIssue,sha);
  assert.equal(validateMissingSecretInputs({missingNames:["STAFF_PASSWORD_PEPPER"],custody:parsed.custody,sourcePresence:{STAFF_PASSWORD_PEPPER:true}}),true);
  assert.throws(()=>validateMissingSecretInputs({missingNames:["STAFF_PASSWORD_PEPPER"],custody:{},sourcePresence:{STAFF_PASSWORD_PEPPER:true}}),/MISSING_CUSTODY/);
  assert.throws(()=>validateMissingSecretInputs({missingNames:["STAFF_PASSWORD_PEPPER"],custody:parsed.custody,sourcePresence:{}}),/MISSING_SOURCE/);
});
test("required inventory fails closed",()=>{
  assert.equal(requireAllSecretNames(REQUIRED_PRODUCTION_SECRETS),true);
  assert.throws(()=>requireAllSecretNames(REQUIRED_PRODUCTION_SECRETS.slice(1)),/PARENT_PIN_PEPPER/);
});
test("required production bindings must be unique secret_text bindings",()=>{
  const valid=REQUIRED_PRODUCTION_SECRETS.map(name=>({name,type:"secret_text"}));
  assert.equal(requireAllSecretBindings(valid),true);
  assert.throws(()=>requireAllSecretBindings(valid.map(row=>row.name==="STAFF_PASSWORD_PEPPER"?{...row,type:"plain_text"}:row)),/INVALID_PRODUCTION_SECRET_BINDING_TYPE:STAFF_PASSWORD_PEPPER/);
  assert.throws(()=>requireAllSecretBindings([...valid,{name:"STAFF_PASSWORD_PEPPER",type:"secret_text"}]),/INVALID_PRODUCTION_SECRET_BINDING_COUNT:STAFF_PASSWORD_PEPPER:2/);
  assert.throws(()=>requireAllSecretBindings(valid.filter(row=>row.name!=="STAFF_PASSWORD_PEPPER")),/INVALID_PRODUCTION_SECRET_BINDING_COUNT:STAFF_PASSWORD_PEPPER:0/);
});
test("exact PASS evidence persistence is retry-idempotent",()=>{
  const body="PRODUCTION_RUNTIME_SECRET_BOOTSTRAP: PASS\nWorkflow run: 123";
  assert.equal(exactBotEvidenceCount([],body),0);
  assert.equal(exactBotEvidenceCount([{user:{login:"github-actions[bot]"},body}],body),1);
  assert.equal(exactBotEvidenceCount([{user:{login:"github-actions[bot]"},body},{user:{login:"github-actions[bot]"},body}],body),2);
  assert.equal(exactBotEvidenceCount([{user:{login:"vmtct"},body}],body),0);
});
test("custody hash commits exact opaque refs in canonical secret order",()=>{
  const parsed=parseBootstrapIssue(bootstrapIssue,sha);
  const names=["PRACTICE_PUBLICATION_HMAC_KEY_V1","STAFF_PASSWORD_PEPPER"];
  const expected=custodyRefsHash(names,parsed.custody);
  assert.equal(expected,custodyRefsHash([...names].reverse(),parsed.custody));
  assert.notEqual(expected,custodyRefsHash(names,{...parsed.custody,STAFF_PASSWORD_PEPPER:"vault://prod/changed"}));
  assert.throws(()=>custodyRefsHash(names,{...parsed.custody,STAFF_PASSWORD_PEPPER:""}),/INVALID_CUSTODY_REF_STAFF_PASSWORD_PEPPER/);
  assert.throws(()=>custodyRefsHash(["UNKNOWN"],parsed.custody),/UNKNOWN_PRODUCTION_SECRET/);
});
test("release custody hash uses the immutable original-missing subset",()=>{
  const parsed=parseBootstrapIssue(bootstrapIssue,sha);
  const partial=REQUIRED_PRODUCTION_SECRETS.slice(2);
  const partialCustody=Object.fromEntries(partial.map(name=>[name,parsed.custody[name]]));
  const partialAttestations=Object.fromEntries(partial.map(name=>[name,custodyAttestations[name]]));
  const partialHash=custodyMaterialHash(partial,parsed.custody,custodyAttestations);
  assert.equal(partialHash,custodyMaterialHash([...partial].reverse(),partialCustody,partialAttestations));
  assert.notEqual(partialHash,custodyMaterialHash(REQUIRED_PRODUCTION_SECRETS,parsed.custody,custodyAttestations));
  assert.equal(custodyMaterialHash([],{},{}),custodyMaterialHash([],parsed.custody,custodyAttestations));
  assert.throws(()=>custodyMaterialHash(partial,partialCustody,{...partialAttestations,STAFF_PASSWORD_PEPPER:""}),/INVALID_CUSTODY_ATTESTATION_STAFF_PASSWORD_PEPPER/);
});
test("release binds exactly one referenced bootstrap issue",()=>{
  const result=validateReleaseBootstrapReference({releaseBody:`CORE_SHA: ${sha}\nCONFIRM: RELEASE_PRODUCTION\nPRODUCTION_SECRET_BOOTSTRAP_ISSUE: ${issueNumber}`,bootstrapIssue,currentSha:sha});
  assert.equal(result.issueNumber,issueNumber); assert.equal(result.operationHash,operationHash(sha,issueNumber));
  assert.throws(()=>validateReleaseBootstrapReference({releaseBody:`PRODUCTION_SECRET_BOOTSTRAP_ISSUE: ${issueNumber}\nPRODUCTION_SECRET_BOOTSTRAP_ISSUE: ${issueNumber}`,bootstrapIssue,currentSha:sha}),/INVALID_PRODUCTION_SECRET_BOOTSTRAP_ISSUE/);
});
test("newest exact terminal status cannot skip a newer HOLD or untrusted write",()=>{
  const context=terminalContext(operationHash(sha,issueNumber));
  const newest=newestExactContext([{id:1,context,state:"success",updated_at:"2026-09-07T00:00:00Z"},{id:2,context,state:"failure",updated_at:"2026-09-07T00:01:00Z"}],context);
  assert.equal(newest.id,2);
});
test("trusted terminal pass binds bot, run, workflow and issue PASS evidence",()=>{
  const hash=operationHash(sha,issueNumber), context=terminalContext(hash), runId=12345;
  const status={context,state:"success",creator:{login:"github-actions[bot]",type:"Bot"},target_url:`https://github.com/vmtct/pino-core/actions/runs/${runId}`};
  const run={id:runId,repository:{full_name:"vmtct/pino-core"},event:"issues",head_sha:sha,status:"completed",conclusion:"success",actor:{login:"vmtct"},triggering_actor:{login:"vmtct"},workflow_id:77};
  const workflow={id:77,path:PRODUCTION_SECRET_WORKFLOW_PATH};
  const body=`PRODUCTION_RUNTIME_SECRET_BOOTSTRAP: PASS\nCore source: ${sha}\nBootstrap issue: ${issueNumber}\nWorkflow run: ${runId}\nOperation hash: ${hash}\nWorker: pino-core\nEnvironment: production`;
  assert.equal(validateTrustedTerminalPass({status,run,workflow,coreSha:sha,operationHash:hash,issueNumber,issueComments:[{body}]}),true);
  assert.throws(()=>validateTrustedTerminalPass({status:{...status,creator:{login:"vmtct",type:"User"}},run,workflow,coreSha:sha,operationHash:hash,issueNumber,issueComments:[{body}]}),/UNTRUSTED/);
});
test("worker version inventory and step identities fail closed",()=>{
  const hash=operationHash(sha,issueNumber), v1="11111111-1111-1111-1111-111111111111", v2="22222222-2222-2222-2222-222222222222";
  assert.deepEqual(normalizeVersionIds([{id:v2},{id:v1}]),[v1,v2]);
  assert.deepEqual(diffVersionInventory([v1],[v1,v2]),{added:[v2],removed:[]});
  assert.match(versionInventoryHash([v1]),/^[0-9a-f]{64}$/);
  assert.equal(secretStepTag(hash,3),`psb-${hash.slice(0,12)}-s03`);
  assert.match(secretStepMessage(hash,3,"STAFF_PASSWORD_PEPPER"),/step 03 STAFF_PASSWORD_PEPPER$/);
  assert.equal(parseStepSuccessDescription(`SUCCESS STAFF_PASSWORD_PEPPER ${v2}`,"STAFF_PASSWORD_PEPPER"),v2);
  assert.throws(()=>parseStepSuccessDescription(`SUCCESS STAFF_PASSWORD_PEPPER ${v2} trailing`,"STAFF_PASSWORD_PEPPER"),/INVALID_STEP/);
});
test("partial-run recovery understands Wrangler's rolling 10-version window",()=>{
  const id=(n)=>`${String(n).padStart(8,"0")}-0000-0000-0000-000000000000`;
  const short=[id(1),id(2)], full=Array.from({length:10},(_,i)=>id(i+1));
  assert.deepEqual(classifyPendingStepRecovery({expectedVersions:short,currentVersions:short,hasPendingStep:false}),{action:"CONTINUE",versionId:null,expectedWindow:short});
  assert.deepEqual(classifyPendingStepRecovery({expectedVersions:short,currentVersions:short,hasPendingStep:true}),{action:"RETRY_WRITE",versionId:null,expectedWindow:short});
  assert.deepEqual(classifyPendingStepRecovery({expectedVersions:short,currentVersions:[...short,id(3)],hasPendingStep:true}),{action:"RECOVER_WRITTEN_VERSION",versionId:id(3),expectedWindow:[...short,id(3)]});
  const rolled=[...full.slice(1),id(11)];
  assert.deepEqual(advanceRecentVersionWindow(full,id(11)),rolled);
  assert.deepEqual(classifyPendingStepRecovery({expectedVersions:full,currentVersions:rolled,hasPendingStep:true}),{action:"RECOVER_WRITTEN_VERSION",versionId:id(11),expectedWindow:rolled});
  assert.throws(()=>classifyPendingStepRecovery({expectedVersions:full,currentVersions:rolled,hasPendingStep:false}),/OUT_OF_BAND_WORKER_VERSION_DRIFT/);
  assert.throws(()=>classifyPendingStepRecovery({expectedVersions:full,currentVersions:[...full.slice(2),id(11),id(12)],hasPendingStep:true}),/AMBIGUOUS_RECENT_WORKER_VERSION_DRIFT/);
  assert.throws(()=>classifyPendingStepRecovery({expectedVersions:full,currentVersions:[...full.slice(0,9),id(11)],hasPendingStep:true}),/INVALID_RECENT_WORKER_VERSION_WINDOW_TRANSITION/);
  assert.throws(()=>normalizeRecentVersionWindow([...full,id(11)]),/RECENT_WORKER_VERSION_WINDOW_TOO_LARGE/);
});

test("canonical status contexts reject overlength and non-ASCII evidence",()=>{
  const hash=operationHash(sha,issueNumber);
  assert.equal(validateCanonicalStatusContext(terminalContext(hash),78),true);
  assert.equal(validateCanonicalStatusContext(stepContext(hash,1),81),true);
  assert.throws(()=>validateCanonicalStatusContext("x".repeat(101),100),/INVALID_STATUS_CONTEXT_LENGTH:101/);
  assert.throws(()=>validateCanonicalStatusContext("é"+"x".repeat(77),78),/INVALID_STATUS_CONTEXT_ASCII/);
  assert.throws(()=>validateCanonicalStatusContext(terminalContext(hash),101),/INVALID_EXPECTED_STATUS_CONTEXT_LENGTH/);
});

test("terminal promotion behavior fails closed across missing, HOLD, stale, forged, and wrong-run evidence",()=>{
  const hash=operationHash(sha,issueNumber), context=terminalContext(hash), runId=12345;
  const status={id:10,context,state:"success",updated_at:"2026-09-07T00:01:00Z",creator:{login:"github-actions[bot]",type:"Bot"},target_url:`https://github.com/vmtct/pino-core/actions/runs/${runId}`};
  const run={id:runId,repository:{full_name:"vmtct/pino-core"},event:"issues",head_sha:sha,status:"completed",conclusion:"success",actor:{login:"vmtct"},triggering_actor:{login:"vmtct"},workflow_id:77};
  const workflow={id:77,path:PRODUCTION_SECRET_WORKFLOW_PATH};
  const body=`PRODUCTION_RUNTIME_SECRET_BOOTSTRAP: PASS\nCore source: ${sha}\nBootstrap issue: ${issueNumber}\nWorkflow run: ${runId}\nOperation hash: ${hash}\nWorker: pino-core\nEnvironment: production`;
  const base={statuses:[status],run,workflow,coreSha:sha,operationHash:hash,issueNumber,issueComments:[{body}]};
  assert.equal(requireTrustedTerminalPromotion(base).id,10);
  assert.throws(()=>requireTrustedTerminalPromotion({...base,statuses:[]}),/MISSING_TERMINAL_STATUS/);
  assert.throws(()=>requireTrustedTerminalPromotion({...base,statuses:[status,{...status,id:11,state:"failure",updated_at:"2026-09-07T00:02:00Z"}]}),/TERMINAL_STATUS_NOT_PASS/);
  assert.throws(()=>requireTrustedTerminalPromotion({...base,statuses:[{...status,context:stepContext(hash,1)}]}),/MISSING_TERMINAL_STATUS/);
  assert.throws(()=>requireTrustedTerminalPromotion({...base,statuses:[{...status,creator:{login:"vmtct",type:"User"}}]}),/UNTRUSTED_STATUS_CREATOR/);
  assert.throws(()=>requireTrustedTerminalPromotion({...base,statuses:[{...status,target_url:"https://github.com/vmtct/pino-core/actions/runs/999"}]}),/INVALID_STATUS_TARGET_URL/);
  assert.throws(()=>requireTrustedTerminalPromotion({...base,run:{...run,repository:{full_name:"vmtct/other"}}}),/INVALID_BOOTSTRAP_RUN/);
  assert.throws(()=>requireTrustedTerminalPromotion({...base,run:{...run,event:"workflow_dispatch"}}),/INVALID_BOOTSTRAP_RUN/);
  assert.throws(()=>requireTrustedTerminalPromotion({...base,run:{...run,head_sha:"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}}),/BOOTSTRAP_RUN_SHA_MISMATCH/);
  assert.throws(()=>requireTrustedTerminalPromotion({...base,run:{...run,status:"in_progress",conclusion:null}}),/BOOTSTRAP_RUN_NOT_SUCCESS/);
  assert.throws(()=>requireTrustedTerminalPromotion({...base,run:{...run,actor:{login:"other"}}}),/INVALID_BOOTSTRAP_RUN_ACTOR/);
  assert.throws(()=>requireTrustedTerminalPromotion({...base,run:{...run,triggering_actor:{login:"other"}}}),/INVALID_BOOTSTRAP_RUN_ACTOR/);
  assert.throws(()=>requireTrustedTerminalPromotion({...base,workflow:{id:78,path:PRODUCTION_SECRET_WORKFLOW_PATH}}),/INVALID_BOOTSTRAP_WORKFLOW/);
  assert.throws(()=>requireTrustedTerminalPromotion({...base,workflow:{id:77,path:".github/workflows/other.yml"}}),/INVALID_BOOTSTRAP_WORKFLOW/);
  assert.throws(()=>requireTrustedTerminalPromotion({...base,issueComments:[]}),/MISSING_BOOTSTRAP_PASS_EVIDENCE/);
  assert.throws(()=>requireTrustedTerminalPromotion({...base,issueComments:[{body:body.replace(`Workflow run: ${runId}`,"Workflow run: 999")}]}),/MISSING_BOOTSTRAP_PASS_EVIDENCE/);
  const otherHash=operationHash(sha,issueNumber+1);
  assert.throws(()=>requireTrustedTerminalPromotion({...base,statuses:[{...status,context:terminalContext(otherHash)}]}),/MISSING_TERMINAL_STATUS/);
});

test("all names present or step SUCCESS alone never substitutes for terminal PASS",()=>{
  const hash=operationHash(sha,issueNumber);
  assert.equal(requireAllSecretNames(REQUIRED_PRODUCTION_SECRETS),true);
  assert.throws(()=>requireTrustedTerminalPromotion({statuses:[],run:{},workflow:{},coreSha:sha,operationHash:hash,issueNumber,issueComments:[]}),/MISSING_TERMINAL_STATUS/);
  assert.throws(()=>requireTrustedTerminalPromotion({statuses:[{context:stepContext(hash,1),state:"success"}],run:{},workflow:{},coreSha:sha,operationHash:hash,issueNumber,issueComments:[]}),/MISSING_TERMINAL_STATUS/);
});
test("production bootstrap workflow is sole statuses write workflow",()=>{
  const dir=new URL("../.github/workflows/",import.meta.url);
  const workflows=readdirSync(dir).filter(n=>/\.ya?ml$/.test(n)).map(name=>({path:`.github/workflows/${name}`,statusesWrite:/^\s*statuses:\s*write\s*$/m.test(readFileSync(new URL(name,dir),"utf8"))}));
  assert.equal(assertSoleStatusesWriter(workflows),true);
});
test("production workflows fail closed on repository, authorization duplication, and persist stable step evidence",()=>{
  const workflow=readFileSync(new URL("../.github/workflows/production-runtime-secret-bootstrap.yml",import.meta.url),"utf8");
  const release=readFileSync(new URL("../.github/workflows/core-production-release.yml",import.meta.url),"utf8");
  for (const text of [workflow,release]) assert.match(text,/\[ "\$repo" = "vmtct\/pino-core" \]/);
  assert.match(workflow,/Authorization issue must contain exactly one CORE_SHA line/);
  assert.match(release,/Bootstrap issue must contain exactly one CORE_SHA line/);
  assert.match(release,/Release authorization must contain exactly one CORE_SHA line/);
  assert.match(workflow,/Action: PLT_PRODUCTION_SECRET_BOOTSTRAPPED/);
  assert.doesNotMatch(workflow,/pre-ga-production-reset\.yml/);
  assert.doesNotMatch(workflow,/PRE_GA production reset #/);
  assert.doesNotMatch(workflow,/PRE_GA_PRODUCTION_RESET/);
  assert.doesNotMatch(workflow,/production reset terminal receipt/i);
  assert.doesNotMatch(workflow,/production reset PASS/i);
  const jobEnv=workflow.slice(workflow.indexOf("    env:\n"),workflow.indexOf("    steps:\n"));
  assert.doesNotMatch(jobEnv,/PINO_PRODUCTION_SOURCE_/);
  const mutationBlock=workflow.slice(workflow.indexOf("- name: Revalidate and materialize missing production secrets"));
  for(const name of REQUIRED_PRODUCTION_SECRETS) assert.match(mutationBlock,new RegExp(`PINO_PRODUCTION_SOURCE_${name}:`));
  assert.match(workflow,/Custody refs hash:/);
  assert.match(release,/PRODUCTION_SECRET_CUSTODY_HASH/);
  for(const field of ["Observed version IDs:","Candidate added version IDs:","Pending step context:","Pending step tag:","Pending step message:","Pending expected inventory hash:"]) assert.match(workflow,new RegExp(field));
  assert.match(workflow,/\.type=="secret_text"/);
  assert.match(release,/\.type=="secret_text"/);
  assert.match(release,/\(\$m\|length\)==1/);
  assert.match(workflow,/evidence_count/);
  assert.match(workflow,/Duplicate exact PASS evidence already exists/);
  assert.match(workflow,/STEP \$\(printf '%02d'/);
  assert.match(workflow,/Step mapping:/);
  assert.match(release,/Action: PLT_PRODUCTION_SECRET_BOOTSTRAPPED/);
});
test("release executable gates use valid state filters and strict bootstrap-reference cardinality",()=>{
  const release=readFileSync(new URL("../.github/workflows/core-production-release.yml",import.meta.url),"utf8");
  assert.doesNotMatch(release,/jq -r '\\.state'/);
  const stateFilters=[...release.matchAll(/jq -r '([^']*state[^']*)'/g)].map(m=>m[1]);
  assert.deepEqual(stateFilters,[".state",".state",".state",".state"]);
  assert.match(release,/release-request\.mjs --cmd verify/);
  assert.match(release,/bootstrap_issue="\$\(jq -r '\.bootstrapIssue' <<<"\$request_verdict"\)"/);
  assert.equal((release.match(/grep -Ec '\^PRODUCTION_SECRET_BOOTSTRAP_ISSUE:'/g)??[]).length,1);
  for(const body of [
    `CORE_SHA: ${sha}\nCONFIRM: RELEASE_PRODUCTION\nPRODUCTION_SECRET_BOOTSTRAP_ISSUE: ${issueNumber}\nPRODUCTION_SECRET_BOOTSTRAP_ISSUE: ${issueNumber+1}`,
    `CORE_SHA: ${sha}\nCONFIRM: RELEASE_PRODUCTION\nPRODUCTION_SECRET_BOOTSTRAP_ISSUE: ${issueNumber}\nPRODUCTION_SECRET_BOOTSTRAP_ISSUE: malformed`,
  ]) assert.throws(()=>validateReleaseBootstrapReference({releaseBody:body,bootstrapIssue,currentSha:sha}),/INVALID_PRODUCTION_SECRET_BOOTSTRAP_ISSUE/);
});

test("workflow never generates durable secret material and release enumerates all secrets",()=>{
  const workflow=readFileSync(new URL("../.github/workflows/production-runtime-secret-bootstrap.yml",import.meta.url),"utf8");
  const release=readFileSync(new URL("../.github/workflows/core-production-release.yml",import.meta.url),"utf8");
  assert.doesNotMatch(workflow,/openssl\s+rand|uuidgen|randomUUID|Math\.random/);
  for(const name of REQUIRED_PRODUCTION_SECRETS){ assert.match(workflow,new RegExp(name)); assert.match(release,new RegExp(name)); }
  assert.match(release,/select\(\.user\.login=="github-actions\[bot\]"\)/);
  assert.match(release,/Expected exactly one trusted append-only bootstrap PASS evidence record/);
  assert.equal((workflow.match(/gh api --paginate \"\/repos\/\$\{repo\}\/issues\/\$\{ISSUE_NUMBER\}\/comments\?per_page=100\" --jq \'\.\[\]\' \| jq -s \'\.\'/g) ?? []).length,4);
  assert.equal((release.match(/gh api --paginate \"\/repos\/\$\{repo\}\/issues\/\$\{PRODUCTION_SECRET_BOOTSTRAP_ISSUE\}\/comments\?per_page=100\" --jq \'\.\[\]\' \| jq -s \'\.\'/g) ?? []).length,2);
  assert.match(release,/Bootstrap issue lacks exact custody evidence for \${binding}/);
  assert.doesNotMatch(workflow,/echo\s+\$\{?PINO_PRODUCTION_SOURCE_/);
  assert.match(workflow,/group:\s*pino-core-production/);
  assert.match(release,/group:\s*pino-core-production/);
  assert.match(workflow,/PRODUCTION_RUNTIME_SECRET_BOOTSTRAP: START/);
  assert.match(workflow,/start_body="\$\(cat <<EOF/);
  assert.match(workflow,/hold_body="\$\(cat <<EOF/);
  assert.match(workflow,/evidence="\$\(cat <<EOF/);
  assert.doesNotMatch(workflow,/(?:start_body|hold_body|evidence)="[^"\n]*\\n/);
  const allSourcePreflight=workflow.indexOf("Fail closed on the complete original missing-secret source set before any production secret write.");
  const firstSecretWrite=workflow.indexOf("npx wrangler versions secret put");
  assert.ok(allSourcePreflight>0 && firstSecretWrite>allSourcePreflight);
  assert.match(workflow,/for target in "\$\{before_missing\[@\]\}"; do[\s\S]*source_name="PINO_PRODUCTION_SOURCE_\$\{target\}"[\s\S]*Authorized source mirror is unavailable/);
  assert.match(workflow,/Only missing bindings were materialized[\s\S]*Existing bindings were not rotated/);
  assert.ok((workflow.match(/has_original_missing "\$target" \|\| continue/g)??[]).length>=2);
  assert.match(workflow,/became present without canonical step provenance/);
  assert.match(workflow,/status_write pending/);
  assert.match(workflow,/versions secret put .*--tag .*--message/);
  assert.match(workflow,/Unexpected out-of-band Worker version drift/);
  assert.match(workflow,/CURRENT_ISSUE_BODY/);
  assert.doesNotMatch(workflow,/refs < <\(printf '%s\\n' "\$ISSUE_BODY"/);
  assert.match(release,/PASS\[\[:space:\]\]start=/);
  assert.match(release,/Newest production-secret terminal status changed before traffic promotion/);
  assert.match(release,/Cannot re-read Founder release issue before traffic promotion/);
  assert.match(release,/Canonical bootstrap workflow is not active/);
  assert.match(release,/Cannot re-read canonical bootstrap workflow before traffic promotion/);
  assert.match(release,/Bootstrap workflow run identity changed before traffic promotion/);
  assert.match(release,/Cannot re-read bootstrap PASS evidence before traffic promotion/);
  assert.match(release,/Trusted bootstrap START evidence changed before traffic promotion/);
  assert.match(release,/Trusted bootstrap PASS evidence changed before traffic promotion/);
  assert.match(release,/PRODUCTION_SECRET_BOOTSTRAP_WORKFLOW_ID/);
  assert.match(release,/PRODUCTION_SECRET_BEFORE_MISSING/);
  assert.match(release,/selected=0; for missing in "\$\{missing_names\[@\]\}"/);
  assert.match(release,/final_missing_names=\(\); if \[ "\$PRODUCTION_SECRET_BEFORE_MISSING" != "none" \]/);
  assert.match(release,/selected=0; for missing in "\$\{final_missing_names\[@\]\}"/);
});
