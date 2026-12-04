import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {reviewGreenfieldJournalPerimeterArtifact as review} from './greenfield-journal-perimeter-artifact-review.mjs';
const repo='vmtct/pino-core',repoId=1332939115,file='core-greenfield-journal-perimeter.yml',workflow='.github/workflows/'+file,sourceSha='a'.repeat(40),account='952c3c8a236f8e4cbcf6ee10b86ad70c',runId=23,artifactId=24;
const hash=b=>createHash('sha256').update(b).digest('hex');
const seal=b=>({...b,evidenceHash:hash(JSON.stringify(b))});
const flags={releaseAuthorized:false,rollbackAuthorized:false,reopenAuthorized:false,deployable:false,providerEvidenceVerified:false,hostedDurabilityVerified:false,runtimeAdmitted:false,writerClosureVerified:false};
const obs={kind:'PINO_GREENFIELD_JOURNAL_BUCKET_OBSERVATION_V1',status:'REVIEW_JOURNAL_BUCKET_PERIMETER_ONLY',reasons:[],accountId:account,expectedSourceSha:sourceSha,observedAt:'2026-12-04T10:00:10.000Z',name:'pino-q1-journal-pap1017',bucketId:'6bc282b12f3145238ce619d9bc35656d',createdAt:'2026-12-04T09:21:42.305Z',jurisdiction:'default',storageClass:'Standard',managedPublic:false,customDomainCount:0,lifecycleSafe:true,lifecycleRuleCount:1,lockRuleCount:1,proposedPrefixLockObserved:true,policyDigest:'b'.repeat(64),lockPolicyApprovalVerified:false,bindingIdentityVerified:false,producerAuthenticated:false,...flags};
const payload={kind:'PINO_GREENFIELD_HOSTED_JOURNAL_PERIMETER_V1',status:'REVIEW_HOSTED_JOURNAL_PERIMETER_ONLY',context:{repository:repo,workflowRef:repo+'/'+workflow+'@refs/heads/main',sourceSha,runId:String(runId),runAttempt:1,actorId:'56582243',accountId:account,confirm:'REVIEW_JOURNAL_BUCKET_PERIMETER_ONLY'},observation:seal(obs),...flags,providerMutationAuthorized:false};
function crc32(b){let c=-1;for(const v of b){c^=v;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^-1)>>>0;}
function zip(name,bytes){const n=Buffer.from(name),crc=crc32(bytes),l=Buffer.alloc(30),c=Buffer.alloc(46),e=Buffer.alloc(22);
 l.writeUInt32LE(0x04034b50);l.writeUInt16LE(20,4);l.writeUInt32LE(crc,14);l.writeUInt32LE(bytes.length,18);l.writeUInt32LE(bytes.length,22);l.writeUInt16LE(n.length,26);
 c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt32LE(crc,16);c.writeUInt32LE(bytes.length,20);c.writeUInt32LE(bytes.length,24);c.writeUInt16LE(n.length,28);
 e.writeUInt32LE(0x06054b50);e.writeUInt16LE(1,8);e.writeUInt16LE(1,10);e.writeUInt32LE(c.length+n.length,12);e.writeUInt32LE(l.length+n.length+bytes.length,16);return Buffer.concat([l,n,bytes,c,n,e]);}
const archiveFor=(b=payload,name='greenfield-hosted-journal-perimeter.json',newline='\n')=>zip(name,Buffer.from(JSON.stringify(seal(b))+newline));
function fixture(archive=archiveFor()){
 const r={id:runId,workflow_id:7,path:workflow,head_sha:sourceSha,head_branch:'main',event:'workflow_dispatch',repository:{id:repoId,full_name:repo},head_repository:{id:repoId,full_name:repo},actor:{login:'vmtct',id:56582243},status:'completed',conclusion:'success',run_attempt:1,created_at:'2026-12-04T10:00:00Z',updated_at:'2026-12-04T10:01:00Z'};
 const a={id:artifactId,name:'greenfield-hosted-journal-perimeter-23-1',expired:false,size_in_bytes:archive.length,digest:'sha256:'+hash(archive),created_at:'2026-12-04T10:00:30Z',expires_at:'2026-12-05T10:00:30Z',workflow_run:{id:runId,repository_id:repoId,head_repository_id:repoId,head_sha:sourceSha,head_branch:'main'}};
 const j={name:'perimeter',run_id:runId,run_attempt:1,head_sha:sourceSha,status:'completed',conclusion:'success',steps:['Run actions/checkout@v4','Run actions/setup-node@v4','Verify exact source before credential use','Collect projected journal perimeter metadata','Verify exact source after observation','Run actions/upload-artifact@v4'].map(name=>({name,status:'completed',conclusion:'success'}))};
 const query='actions/workflows/'+file+'/runs?head_sha='+sourceSha+'&branch=main&per_page=100';
 const data={['actions/workflows/'+file]:{id:7,path:workflow,state:'active'},['actions/runs/'+runId]:r,[query]:{total_count:1,workflow_runs:[structuredClone(r)]},['actions/runs/'+runId+'/attempts/1/jobs?per_page=100']:{total_count:1,jobs:[j]},['actions/runs/'+runId+'/artifacts?per_page=100']:{total_count:1,artifacts:[structuredClone(a)]},['actions/artifacts/'+artifactId]:a,'git/ref/heads/main':{object:{sha:sourceSha}}};
 return {sourceSha,runId,artifactId,archive,now:Date.parse('2026-12-04T10:02:00Z'),api:p=>structuredClone(data[p]),data,r,a,j,query};
}
const noAuthority=r=>{for(const k of [...Object.keys(flags),'providerMutationAuthorized','apiProvenanceAttested','livePolicyVerified'])assert.equal(r[k],false,k);};
test('journal hosted artifact exact run and archive review only',()=>{const r=review(fixture());assert.equal(r.status,'REVIEW_HOSTED_JOURNAL_PERIMETER_ARTIFACT_ONLY',r.reason);assert.equal(r.archiveExtractionVerified,true);assert.equal(r.receiptHash,seal(payload).evidenceHash);noAuthority(r);});
for(const [name,mutate] of [
 ['wrong actor',f=>{f.r.actor.id=1;}],['rerun',f=>{f.r.run_attempt=2;}],['workflow inactive',f=>{f.data['actions/workflows/'+file].state='disabled_manually';}],['wrong job',f=>{f.j.name='other';}],['missing source recheck',f=>{f.j.steps.splice(4,1);}],['failed step',f=>{f.j.steps[3].conclusion='failure';}],['newer run',f=>{f.data[f.query].workflow_runs.push({...f.r,id:99,status:'in_progress'});f.data[f.query].total_count++;}],['wrong archive digest',f=>{f.a.digest='sha256:'+'0'.repeat(64);}],['expired archive',f=>{f.a.expired=true;}],['metadata drift',f=>{f.data['actions/runs/'+runId+'/artifacts?per_page=100'].artifacts[0].name='different';}],['main drift',f=>{f.data['git/ref/heads/main'].object.sha='b'.repeat(40);}],['late main drift',f=>{let calls=0;const original=f.api;f.api=p=>p==='git/ref/heads/main'&&++calls===2?{object:{sha:'b'.repeat(40)}}:original(p);}],['late run drift',f=>{let calls=0;const original=f.api;f.api=p=>p===f.query&&++calls===2?{total_count:0,workflow_runs:[]}:original(p);}]]){
 test('journal hosted receipt HOLD: '+name,()=>{const f=fixture();mutate(f);const r=review(f);assert.equal(r.status,'HOLD',JSON.stringify(r));noAuthority(r);});
}
test('forged resealed observation, context, authority, member and encoding fail',()=>{
 const altered=[
 archiveFor({...payload,observation:seal({...obs,proposedPrefixLockObserved:false})}),
 archiveFor({...payload,observation:seal({...obs,bucketId:'0'.repeat(32)})}),
 archiveFor({...payload,observation:seal({...obs,observedAt:'2026-12-04T09:59:59.000Z'})}),
 archiveFor({...payload,observation:{...seal(obs),evidenceHash:'0'.repeat(64)}}),
 archiveFor({...payload,context:{...payload.context,runId:'99'}}),
 archiveFor({...payload,releaseAuthorized:true}),
 archiveFor({...payload,extra:'unexpected'}),
 archiveFor(payload,'other.json'),archiveFor(payload,undefined,'')
 ];
 for(const a of altered){const r=review(fixture(a));assert.equal(r.status,'HOLD',JSON.stringify(r));noAuthority(r);}
});
