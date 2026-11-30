/** PAP-2468 assignment handoff receipt evaluator. No grants, leases, SQL or commands. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const CID=/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SHA=/^[0-9a-f]{40}$/;
const ISSUE=/^PAP-[1-9]\d*$/;
const REF=/^PAP-[1-9]\d*#[1-9]\d*$/;
const MAX_AGE=15*60000;
const valid=(v,p)=>typeof v==='string'&&p.test(v);
function check(ok,code){if(!ok)throw Error(code);}
function exact(o,fields){check(o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).length===fields.length&&fields.every(k=>Object.hasOwn(o,k)),'INVALID_FIELDS');}
function time(s){check(typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s,'INVALID_INSTANT');return Date.parse(s);}
const same=(a,b)=>a.environment===b.environment&&a.cell===b.cell&&a.centerId===b.centerId&&a.assignmentId===b.assignmentId;
function scope(s){exact(s,['environment','cell','centerId','assignmentId']);check(s.environment==='staging'&&valid(s.cell,/^[a-z][a-z0-9-]{1,63}$/)&&valid(s.centerId,CID)&&valid(s.assignmentId,CID),'INVALID_SCOPE');}
function receipt(r){check(valid(r.ref,REF)&&valid(r.issue,ISSUE)&&r.ref.startsWith(r.issue+'#'),'INVALID_RECEIPT');scope(r.scope);return time(r.recordedAt);}
export function evaluateAssignmentHandoff(x){
 exact(x,['scope','asOf','supplier','receiver','preserveAssignmentId','release','ack','outcome']);
 scope(x.scope);const now=time(x.asOf);
 check(valid(x.supplier,ISSUE)&&valid(x.receiver,ISSUE)&&x.supplier!==x.receiver&&valid(x.preserveAssignmentId,CID)&&x.preserveAssignmentId!==x.scope.assignmentId,'INVALID_HANDOFF_PARTIES');
 let disposition='SUPPLIER_RELEASE_REQUIRED',recorded=null,releaseAt=null,ackAt=null;
 const result=()=>({contract:'PAP2468_ASSIGNMENT_HANDOFF_V1',scope:x.scope,supplier:x.supplier,receiver:x.receiver,disposition,recordedOutcome:recorded,preserveAssignmentId:x.preserveAssignmentId,
 fixtureDisposition:'RETAIN',resourceLease:'NOT_ACQUIRED',executionAuthorized:false,mutationAuthorized:false,freshJitRequired:true,e2e:'NOT_RUN'});
 if(x.release===null){check(x.ack===null&&x.outcome===null,'MISSING_RELEASE');return result();}
 const r=x.release;
 exact(r,['ref','issue','recordedAt','scope','receiver','preserveAssignmentId','otherConsumersReleased']);
 releaseAt=receipt(r);
 check(r.issue===x.supplier&&r.receiver===x.receiver&&same(r.scope,x.scope)&&r.preserveAssignmentId===x.preserveAssignmentId&&releaseAt<=now,'RELEASE_SCOPE_MISMATCH');
 if(r.otherConsumersReleased!==true){check(x.ack===null&&x.outcome===null,'OTHER_CONSUMER_HOLD');disposition='OTHER_CONSUMER_HOLD';return result();}
 disposition='RECEIVER_ACK_REQUIRED';
 if(x.ack===null){check(x.outcome===null,'MISSING_ACK');return result();}
 const a=x.ack;
 exact(a,['ref','issue','recordedAt','scope','releaseRef']);
 ackAt=receipt(a);
 check(a.issue===x.receiver&&same(a.scope,x.scope)&&a.releaseRef===r.ref&&ackAt>=releaseAt&&ackAt<=now,'ACK_SCOPE_MISMATCH');
 disposition='ACKNOWLEDGED_JIT_REQUIRED';
 if(x.outcome===null)return result();
 const o=x.outcome;
 exact(o,['ref','issue','recordedAt','scope','releaseRef','ackRef','coreSha','teamSha','status','requestId','assignmentState','sessionCount','successfulAuditCount','coupledRoleState','preserveAssignmentId','preserveAssignmentState','preserveRoleState','method']);
 const observed=receipt(o);
 check(o.issue===x.receiver&&same(o.scope,x.scope)&&o.releaseRef===r.ref&&o.ackRef===a.ref&&observed>=ackAt&&observed<=now&&valid(o.coreSha,SHA)&&valid(o.teamSha,SHA)&&o.preserveAssignmentId===x.preserveAssignmentId,'OUTCOME_SCOPE_MISMATCH');
 check(['UNCERTAIN','RECONCILED','NOT_RUN'].includes(o.status)&&[null,'ACTIVE','CANCELLED'].includes(o.assignmentState)&&[null,'ACTIVE','INACTIVE'].includes(o.coupledRoleState)&&[null,'ACTIVE','CANCELLED'].includes(o.preserveAssignmentState)&&[null,'ACTIVE','INACTIVE'].includes(o.preserveRoleState)&&[o.sessionCount,o.successfulAuditCount].every(v=>v===null||Number.isSafeInteger(v)&&v>=0),'INVALID_OUTCOME');
 if(o.status==='NOT_RUN'){disposition='ACKNOWLEDGED_JIT_REQUIRED';return result();}
 if(o.status==='UNCERTAIN'){disposition='UNCERTAIN_READBACK_REQUIRED';return result();}
 if(o.sessionCount>0){disposition='CONSUMED_RETAIN';return result();}
 check(o.method==='CANONICAL_BO_CANCELLATION'&&valid(o.requestId,CID),'UNSUPPORTED_RECONCILIATION_METHOD');
 if(o.assignmentState!=='CANCELLED'||o.sessionCount!==0||o.successfulAuditCount!==1||o.coupledRoleState!=='INACTIVE'||o.preserveAssignmentState!=='ACTIVE'||o.preserveRoleState!=='ACTIVE'){
  disposition='RECONCILIATION_PROOF_INCOMPLETE';return result();
 }
 recorded={ref:o.ref,recordedAt:o.recordedAt,requestId:o.requestId,state:'CANCELLED_RETAIN',coreSha:o.coreSha,teamSha:o.teamSha};
 disposition=now-observed>MAX_AGE?'HISTORICAL_CANCELLED_RETAIN':'RECORDED_CANCELLED_RETAIN';
 return result();
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{check(process.argv.length===4&&process.argv[2]==='--input','USAGE');const x=JSON.parse(readFileSync(resolve(process.argv[3]),'utf8'));process.stdout.write(JSON.stringify(evaluateAssignmentHandoff(x),null,2)+'\n');}
 catch(e){process.stderr.write('PAP2468_HANDOFF_REJECTED:'+e.message+'\n');process.exitCode=1;}
}
