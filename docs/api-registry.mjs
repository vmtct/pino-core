// PAP-2988 · Core API Contract Registry. From repo root, Node 20+.
// node docs/api-registry.mjs [search text] [--check]
// JSON from the current working tree (including local edits). Never assume absence = unsupported.
// Paths are relative to the surface dispatcher, not public URLs.
// ACL notes supplement, never replace, surface entry and server checks.
// Review a whole transport before refreshing its blob pin. Add contracts
// in the same PR as route changes. Check service and callers separately.
import {readdirSync,readFileSync} from 'node:fs';
import {Buffer} from 'node:buffer';
import {createHash} from 'node:crypto';
const files=new Map();
function scan(dir){
  for(const entry of readdirSync(dir,{withFileTypes:true})){
    const path=dir+'/'+entry.name;
    if(entry.isDirectory()) scan(path);
    if(!entry.isFile()) continue;
    // Match Git's LF-normalized TypeScript blob IDs on Windows.
    const data=Buffer.from(readFileSync(path,'utf8').replace(/\r\n/g,'\n'));
    files.set(path,createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex'));
  }
}
scan('src/transport');
if(!files.size) throw Error('Run from pino-core root');
const contracts=[], seen=new Set(), errors=[];
const bind=(surface,name,pin,acl)=>{
  const source='src/transport/'+surface+'/'+name+'.ts';
  const current=files.get(source)===pin;
  if(!current) errors.push('Review '+source);
  return (path,input,output,policy=acl,method='GET')=>{
    const key=[surface,method,path].join(' ');
    if(seen.has(key)||!output||!policy) throw Error(key);
    seen.add(key);
    contracts.push({surface,method,path,input,output,acl:policy,source,pin,
      status:current?'transport-reviewed':'review-required',
      capabilitiesForThisOperation:{bulkWrite:false,jsonImport:false,jsonExport:false}});
  };
};
const page=['limit=50','offset=0'], filters=[...page,'search','status','level','pathProgramId','category'];
const catalog='catalog.learning.view';
const mission='learning/missions';
for(const [surface,pin,acl] of [
  ['ho','889efb319ca319349da12fbd1bc5affe8201d93a',catalog],
  ['bo','333e7f8cf43e6de7f6ec908fb627e83d1ffbdbcc','BO entry + (catalog.learning.view OR student.mission_assignment.view with authorized Center scope, assignment-only restricted to PINO Afterschool)'],
  ['tos','2dc28bae286c50287f45bcb684976e39660deaba','TOS staff proof + '+catalog+' / PINO Afterschool']
]){
  const add=bind(surface,'learning-mission-transport',pin,acl);
  add(mission,surface==='tos'?[...page,'search']:surface==='ho'?[...filters,'tagId[] (Staging/dev, max 20 distinct)']:filters,
    surface==='tos'?'ACTIVE Afterschool missions':'Mission list with Staging tags');
  add(mission+'/{missionId}',['missionId UUID'],surface==='bo'?'Mission with Staging tags':'Mission');
  if(surface==='tos')add(mission+'/eligible',['centerId!','runningClassId!','studentId!','localDate!','teachingContextKey!',...page],
    'Eligible mission projection','projectTosEligibleMissions checks staff proof and teaching context');
}
const spec=bind('ho','specialty-v2-founder-transport','fe30615ed80f8d0047f20125d0cee113c8d289e2',catalog);
spec('learning/specialties',[...page,'search','status','pathProgramId'],'Specialty V2 page');
spec('learning/specialties/path-options',[],'Canonical path options');
spec('learning/specialties/{id}',['id!'],'Specialty V2 detail');
bind('bo','specialty-foundation-transport','a36008df43f3c7d0a0c2ff1927df98a71f1d6d4c',catalog+' scoped by path')(
  'specialty/catalog',['pathProgramId (dispatcher body)'],'SpecialtyFoundationService.catalog');
const item=bind('ho','pinoria-item-transport','885bc7b40c986efd098ffddee36363364a27a85a','pinoria.item.view');
// PIS i3 server.cjs via Founder HO item handler, Staging only.
item('pinoria/items/gift-audiences',[],'Array of id, key, revision, audience (MALE/FEMALE/ALL/null)');
item('pinoria/items/gift-audiences',['Idempotency-Key!', 'items! 1..500 unique id/key/revision/previous/audience'],'Atomic receipt count','pinoria.item.manage','POST');
contracts.at(-1).capabilitiesForThisOperation.bulkWrite=true;
item('pinoria/items',[],'Item list including set summaries');
item('pinoria/items/{id}',['id UUID'],'Item or set detail');
item('pinoria/items',['itemInput: key, displayName, type, slot, asset, positionX, positionY','see itemInput/setInput for variants','owned upload','CREATE evidence'],'Created item','pinoria.item.manage','POST');
const garden=bind('ho','pinoria-garden-catalog-transport','4fd6ffccb73e5310583b8ce9ea0ea3852460511c','authorizeFounderHo');
for(const resource of ['items','roots']){
  const path='pinoria/garden/'+resource;
  garden(path,[],'Garden '+resource+' list');
  garden(path+'/{id}',['id!'],'Garden '+resource+' detail');
}
garden('pinoria/garden/templates/{worldId}',['worldId!'],'worldId, revision, status, layoutKey or null');
// PAP-3015 · Delivery. Verified clients in Team lib/tos-class-opening-client,
// ClassClosingPanel, lib/bo-opening-evidence-api, ClosingEvidence, checklist-configuration-facade.
// Single occurrence / assignment operations only. Private photos require the same authenticated scope.
const staffScope=['centerId!','runningClassId!','localDate!'];
const staffClass=bind('workforce','class-opening-transport','0a4325236ba120b7978f120e7471b92542490cff','TOS active staff, Center and occurrence; opening requires assignment');
staffClass('class-opening',staffScope,'Opening, checklist, history','delivery.class_opening.view_self');
staffClass('class-opening',[...staffScope,'photo OR fingerprint + answers'],'Opening snapshot','delivery.class_opening.confirm_self','POST');
staffClass('class-opening/append',[...staffScope,'openingReceiptId!','expectedVersion!','requestKey!','photo(s) or itemPhotos','note'],'Opening snapshot','delivery.class_opening.append_self','POST');
staffClass('class-opening/photo',[...staffScope,'openingReceiptId!','assetId!'],'Private photo MIME + base64','delivery.class_opening.view_self');
staffClass('class-closing',staffScope,'Center confirm_self for opening ID + requirements or scoped closing proof','delivery.class_closing.view_self + assigned staff or original closer');
staffClass('class-closing/photo',[...staffScope,'assetId!'],'Private closing photo MIME + base64','delivery.class_closing.view_self + assigned staff or original closer');
staffClass('class-closing',[...staffScope,'openingReceiptId!','expectedVersion!','fingerprint on initial','answers!'],'Confirmed closing or correction','delivery.class_closing.confirm_self + active Center staff; corrections by closer','POST');
const ev=bind('bo','opening-evidence-transport','ae0718c74ba617c2f093a6e3a89171f39283b36c','delivery.opening_evidence.view in Center');
ev('opening-evidence',['centerId!',...page,'status','subjectType','search','startDate','endDate','phase','unclosed'],'Scoped rows + total','delivery.opening_evidence.view; phase additionally requires delivery.class_closing.view');
for(const close of [false,true]){
 const path=close?'opening-evidence/CLASS/{id}/closing':'opening-evidence/{subjectType}/{id}';
 const read='delivery.opening_evidence.view'+(close?' + delivery.class_closing.view':'');
 ev(path,['centerId!','id!'],'Checklist + review history',read);
 ev(path+'/photo/{assetId}',['centerId!','id!','assetId!'],'Private image MIME + base64',read);
 ev(path+'/review',['centerId!','id!','expectedVersion!','verdict!','reason for rejection',...(close?[]:['roundId!','requestKey!'])],'Review result',read+' + delivery.opening_evidence.review'+(close?' + delivery.class_closing.review':''),'POST');
}
// PAP-3177 integration review: HO uses executeHoChecklistPasswordSession, BO uses the selected Center.
// Capabilities check class scope without loading the catalog. Writes and closing require CHECKLIST_V1.
// Team consumers: lib/checklist-configuration-facade.ts and lib/checklist-configuration-capability.ts.
const config=bind('bo','checklist-configuration-transport','16a869962469554ee79c1b93dd364014da8b3de1','BO selected Center + delivery.class_checklist.view or scoped Founder');
for(const suffix of ['checklist','closing-checklist']){
 const path='running-classes/{runningClassId}/'+suffix;
 config(path,['centerId!','runningClassId!'],'Catalog and current ordered assignment');
 config(path+'/capabilities',['centerId!','runningClassId!'],'Actor, mode and effective keys');
 config(path,['centerId!','runningClassId!','expectedVersion!','itemIds!'],'Assignment revision','delivery.class_checklist.view + manage or scoped Founder','PATCH');
}
config('ho/checklist',[],'Catalog','Founder HO + delivery.checklist.ho_view');
config('ho/checklist/capabilities',[],'Catalog capabilities','Founder HO + delivery.checklist.ho_view');
config('ho/checklist/{id}',['id!'],'Item revision','Founder HO + delivery.checklist.ho_view');
config('ho/checklist',['label!','mode!','status!','idempotency key!'],'Created item','Founder HO catalog view + manage','POST');
config('ho/checklist/{id}',['id!','expectedVersion!','label!','mode!','status!'],'Item revision','Founder HO catalog view + manage','PATCH');
// PAP-3002. Staff self-service and Center-scoped BO feedback, Staging only.
const trainingSelf=bind('workforce','academy','9b35a67fd7c6862c23d9132829daf6445bd30072','TOS + active Center membership + workforce.training.view_self');
trainingSelf('training/academy',['centerId!','code'],'PTS module summaries or saved step and current exam, no keys');
trainingSelf('training/academy',['centerId!','code!','version!','action!','rev','choice','index','examId','slideId','text','Idempotency-Key!'],'Saved learning state or feedback receipt','TOS + active Center membership + workforce.training.view_self + workforce.training.progress_self','POST');
bind('workforce','workforce-training-transport','6baed9f444b00522baa559523360ea9f8317373a','Staging BO + workforce.training.view at Center')('academy/feedback',['centerId!','offset'],'Feedback page without staff identity for BO export to PTS');
const actionIntent=bind('workforce','tos-action-intent-transport','afe0c7a3332fdaad3e6f33470519a52b89b0e038','TOS authorized Staff, current active Center membership, no support actor; Staging only; observation does not grant business action authority');
actionIntent('action-intents',['centerId UUIDv7!','expectedActorId UUIDv7 bound to verified Staff!','events 1..25!','client event UUIDv4, attemptId for terminal, allowlisted action/outcome/reason, ISO client timestamp'],'Exact acceptedIds; immutable client observations, no authoritative domain success','TOS Staff + exact current Center membership, no support','POST');
// PAP-3142. Core Founder dispatch only. Pi3 offline planner is not a live caller.
const comp=bind('founder','companion-v2','0cd11a7433e24b1557ae96570d806d16e886cbe6','Verified Founder, non-production');
const prefix='pinoria/companions/v2/';
const owner=['studentProfileId!','centerId!'];
const scoped='Verified Founder, non-production, active learner affiliation in supplied Center';
comp(prefix+'catalog',[],'Species keys, immutable revisions and status');
contracts.at(-1).capabilitiesForThisOperation.jsonExport=true;
for(const op of ['preview','drafts']){
 comp(prefix+op,['schema!','version!','library!','expectedVersions!'],'Per-key action and Core version',undefined,'POST');
 Object.assign(contracts.at(-1).capabilitiesForThisOperation,{jsonImport:true,bulkWrite:op==='drafts'});
}
comp(prefix+'publish',['revisionId!','expectedVersion!','eggAssetKey!','presentationProfileKey!','forms!','variants (Pina only)'],'Active species ID and key',undefined,'POST');
comp(prefix+'grants',[...owner,'speciesId!','sourceKey!','kind!'],'Grant ID, kind and replay flag',scoped,'POST');
comp(prefix+'owned',owner,'Grants, ownership and attendance progress',scoped,'POST');
comp(prefix+'hatch',[...owner,'grantId!'],'Stable instance ID and replay flag',scoped+'; open visit and delivered PRESENT sessions for new hatch','POST');
// PAP-3166. TOS Care & Progression backend (Staging, Center-scoped, non-support writes).
const compCare=bind('tos','companion-v2-care','7274c3bd624af538d731dd738ec0535340e9f70e','TOS Staff + active Center membership + pinoria.companion.feed (writes, non-support) or pinoria.activity.view (state read)');
compCare(prefix+'state',[...owner],'Owned V2 companion progression states','TOS + pinoria.activity.view at Center','GET');
for(const [op,fields,out] of [
  ['feed',[...owner,'grantId!','cropKey!','expectedVersion!','itemId (optional Sky Garden inventory consume)','Idempotency-Key!'],'XP gained, favorite/mutation flags, next level and version'],
  ['bond',[...owner,'grantId!','points!','type (care|quest|session|garden)!','expectedVersion!','Idempotency-Key!'],'Bond, tier (B1-B5) and source cap'],
  ['evolve',[...owner,'grantId!','targetForm!','expectedVersion!','Idempotency-Key!'],'Irreversible next form and unlocked forms'],
  ['display',[...owner,'grantId!','form!','expectedVersion!','Idempotency-Key!'],'Active display form'],
  ['nickname',[...owner,'grantId!','nickname!','expectedVersion!','Idempotency-Key!'],'Saved nickname (max 36)'],
  ['assign',[...owner,'grantId!','slot (idle|garden|avatar)!','expectedVersion!','Idempotency-Key!'],'Assigned slot (garden max 4, avatar max 1)'],
  ['release',[...owner,'grantId!','expectedVersion!','Idempotency-Key!'],'Released timestamp and plsCredited (1-3* only)'],
]){
  compCare(prefix+op,fields,out,undefined,'POST');
}
// PAP-3177. Workforce dispatcher, stationRequest + StationShiftCommandStore. Draft Staging only.
// Verified caller: pap3177-station-shift-storage.node-test.mjs via executeWorkforceAsPrincipal.
// PAP-944 header integration pending. No verified live client or bulk/import/export.
const stationAcl='Staging TOS, active self Staff, exact Center assignment, leader responsibility, open session + workforce.station_shift.view_self';
const station=bind('workforce','station-shift-transport','b03682ff9709539ed2b114fec7f926305735b51c',stationAcl);
station('duty/station-shift/admission',['centerId!'],'Own identity, Center and local date only; no duty or session','Staging TOS, active self Staff, exact Center and explicit workforce.station_shift.workspace_access; no operational grant');
const stationSlot=['centerId!','workDate!','assignmentId!','sessionId!'];
station('duty/station-shift',stationSlot,'Scope, state/version, phase, checklist facts or blocked reason, frozen revision when open');
station('duty/station-shift',[...stationSlot,'phase!','expectedStateVersion!','expectedConfigId!','expectedConfigVersion!','checkedItemIds!','Idempotency-Key!'],
 'Transition receipt or identical replay',stationAcl+' + workforce.station_shift.confirm_self','POST');
// PAP-3177 Pi3 manual JSON via HoChecklistControlPlane, no bulk writes.
const shiftConfig=bind('ho','shift-checklist','646c4e93f548733b273d36ec4a620a6d5511f101','Staging Founder HO + BO entry + delivery.checklist.ho_view');
shiftConfig('ho/checklist/shifts',[],'Pi3 snapshot: templates with latest revision + published catalog');
shiftConfig('ho/checklist/shifts',['schema=1','shiftTemplateId!','centerId|null!','expectedVersion!','catalogItems[phase,itemId,version]!','Idempotency-Key SHA256!'],'One shift revision and frozen items or replay','Staging Founder HO + BO entry + delivery.checklist.ho_view + ho_manage','POST');
contracts.at(-1).capabilitiesForThisOperation.jsonImport=true;
const args=process.argv.slice(2);
const query=args.filter(x=>x!=='--check').join(' ').toLowerCase();
const matches=x=>JSON.stringify(x).toLowerCase().includes(query);
const index=[...files].map(([source,blob])=>({source,blob,
  reviewedOperations:contracts.filter(x=>x.source===source&&x.status==='transport-reviewed').length}));
const results=contracts.filter(matches);
const sources=index.filter(x=>matches(x)||results.some(c=>c.source===x.source));
console.log(JSON.stringify({schemaVersion:1,sourceTree:"working-copy",scope:'Staging, selected operations only. File index is discovery, not API coverage. Surface is not proof of active client use. ! = required. Check upstream routers, services and live callers before reuse.',
  totalFiles:index.length,totalOperations:contracts.length,errors,contracts:results,sources},null,2));
if(args.includes('--check')&&errors.length)process.exitCode=1;
