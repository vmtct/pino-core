import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {classifyCutoverReadback as classify,expectedCutoverDigests} from "./pap2098-release-readback.mjs";
import {planCutover} from "../src/modules/access-control/application/custom-attribute-cutover/pap2098-custom-attribute-cutover-plan.ts";
import {PERMISSION_REGISTRY} from "../src/modules/access-control/domain/permission-registry.ts";
const legacy=["identity.parent_custom_attribute.manage","student.custom_attribute.manage"],reads=["team.bo.access","student.profile.view","membership.subscription.view","identity.parent_directory.view"];
const shared=PERMISSION_REGISTRY.find(p=>p.key==="custom_attribute.manage"),t="2026-11-17T01:20:00.000Z",prior="2026-11-16T00:00:00.000Z";
function input(){
 const before={environment:"staging",identities:legacy.map((key,i)=>({...shared,key,domain:i===0?"identity":"student"})),legacyGrantRoleKeys:["pino-center-manager-staging"],role:{id:"synthetic-role",key:"pino-center-manager-staging",type:"custom",status:"active",updatedAt:prior,permissionKeys:[...legacy,...reads]},assignments:[{id:"assignment",userId:"manager",centerId:"center",scopeType:"CENTER",centerKey:"can-tho",status:"active",userStatus:"active",centerStatus:"active",effectiveFrom:prior,effectiveUntil:null}],founderBinding:{founderUserId:"founder",managerRoleId:"synthetic-role",revision:1,status:"active",permissionKeys:["student.profile.edit","student.intake.create_center"],revision2Rows:0}};
 const approvedPlan=planCutover(PERMISSION_REGISTRY,before,t),approvedDigest=createHash("sha256").update(JSON.stringify(approvedPlan)).digest("hex");
 const approvalReceipt="PAP-2098#1",payload={jiraTask:"PAP-2098",approvalReceipt,snapshotDigest:approvedDigest},audit={actor_type:"user",actor_id:"founder",environment:"staging",outcome:"succeeded",request_id:"request",occurred_at:t};
 const audits=[{...audit,action:"ACCESS_PERMISSION_REGISTRY_CHANGED",subject_type:"access_permission_registry",payload_json:JSON.stringify({...payload,registryRevision:"revision",addedKeys:["custom_attribute.manage"]})},{...audit,action:"ACCESS_ROLE_UPDATED",subject_type:"access_role",subject_id:before.role.id,payload_json:JSON.stringify({...payload,previousPermissionKeys:approvedPlan.role.previousPermissionKeys,permissionKeys:approvedPlan.role.permissionKeys,assignmentId:before.assignments[0].id})}];
 const revisions=[{reconciled_request_id:"request",reconciled_at:t,registry_revision:"revision",added_keys_json:'["custom_attribute.manage"]',previous_persisted_count:2,new_persisted_count:3}];
 const observed={...before,identities:[...before.identities,shared],legacyGrantRoleKeys:[],role:{...before.role,updatedAt:t,permissionKeys:approvedPlan.role.permissionKeys}};
 return {before,approvedPlan,approvedDigest,approvalReceipt,observed,audits,revisions};
}
test("exact prestate and independently bound committed state",()=>{
 const x=input();
 assert.equal(classify({...x,observed:x.before,audits:[],revisions:[]}).state,"PRESTATE");
 const a=classify(x), expected=expectedCutoverDigests(x.before,x.approvedPlan);assert.equal(a.state,"COMMITTED");assert.equal(a.requestId,"request");assert.equal(a.snapshotDigest,expected.postSnapshotDigest);assert.equal(classify({...x,observed:x.before,audits:[],revisions:[]}).snapshotDigest,expected.preSnapshotDigest);
 assert.equal(classify({...x,observed:{...x.observed,identities:[...x.observed.identities].reverse()}}).snapshotDigest,a.snapshotDigest);
});
test("partial/mismatched receipts cannot authorize recovery",()=>{
 const x=input();
 for(const patch of [{audits:[]},{audits:x.audits.slice(0,1)},{revisions:[]},{approvedDigest:"0".repeat(64)},{approvalReceipt:"PAP-2098#2"},{audits:[x.audits[0],{...x.audits[1],request_id:"other"}]},{revisions:[{...x.revisions[0],new_persisted_count:4}]}])assert.equal(classify({...x,...patch}).state,"UNKNOWN");
});
test("scope, retained identity and policy drift fail closed",()=>{
 const x=input();
 for(const patch of [{environment:"production"},{assignments:[{...x.observed.assignments[0],scopeType:"GLOBAL"}]},{founderBinding:{...x.observed.founderBinding,revision2Rows:1}},{role:{...x.observed.role,permissionKeys:[...x.observed.role.permissionKeys,"staff.registration.view"]}},{identities:x.observed.identities.map(p=>p.key===shared.key?{...p,allowedScopes:["GLOBAL"]}:p)}])assert.equal(classify({...x,observed:{...x.observed,...patch}}).state,"UNKNOWN");
});
