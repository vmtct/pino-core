/** PAP-1206 / PAP-1676: actual D1 HO authoring -> TOS definition admission. */
import {env} from 'cloudflare:test';
import {expect,it} from 'vitest';
import {ensureFounderBootstrap} from '../src/modules/access-control/application/bootstrap';
import {createRequestContext} from '../src/app/request-context';
import {executeFounderRequest} from '../src/transport/founder/founder-transport';
import {missionAssignmentDefinitionReadiness,type MissionAssignmentDefinitionEvidence} from '../src/modules/learning-mission/application/tos-mission-assignment-authority';

it('persists exact canonical Path readiness through Founder commands without weakening TOS scoping or prerequisites',async()=>{
 const boot=await ensureFounderBootstrap(env.DB,createRequestContext('development'),'qa-pap1206@pino.invalid');
 const actor={actorType:'founder' as const,subject:boot.founderUserId};
 const path=await env.DB.prepare("SELECT id,code FROM path_programs WHERE code='artchitect' AND status='ACTIVE'").first<{id:string;code:string}>();
 const other=await env.DB.prepare("SELECT id,code FROM path_programs WHERE code='pianohouse' AND status='ACTIVE'").first<{id:string;code:string}>();
 expect(path).not.toBeNull();expect(other).not.toBeNull();
 if(!path||!other)throw new Error('Canonical Path fixtures missing');
 const input={code:'QA-PAP1206-READY',name:'QA Mission',level:1,status:'ACTIVE',category:'PINO Afterschool',plsValue:0,pathProgramId:path.id,pathKeySnapshot:path.code};
 const create=await executeFounderRequest(env,{method:'POST',path:'learning/missions',body:input,idempotencyKey:'qa-pap1206-path-create'},actor);
 expect(create.status).toBe(201);
 const record=(create.body as {data:{id:string;version:number;reconciliation:string;diagnostics:string[]}}).data;
 expect(record).toMatchObject({version:1,reconciliation:'READY',diagnostics:[]});
 const read=()=>env.DB.prepare('SELECT status,reconciliation_status,path_program_id,prerequisite_mission_id,prerequisite_code_snapshot FROM learning_missions WHERE id=?').bind(record.id).first<MissionAssignmentDefinitionEvidence>();
 expect(missionAssignmentDefinitionReadiness(await read(),path.id)).toEqual({allowed:true,reason:null});
 expect(missionAssignmentDefinitionReadiness(await read(),other.id)).toEqual({allowed:false,reason:'MISSION_INELIGIBLE'});
 const replay=await executeFounderRequest(env,{method:'POST',path:'learning/missions',body:input,idempotencyKey:'qa-pap1206-path-create'},actor);
 expect(replay.body).toMatchObject({data:{id:record.id,version:1,reconciliation:'READY'}});
 const mismatch=await executeFounderRequest(env,{method:'PUT',path:'learning/missions/'+record.id,body:{...input,pathKeySnapshot:other.code,expectedVersion:1},idempotencyKey:'qa-pap1206-path-mismatch'},actor);
 expect(mismatch).toMatchObject({status:200,body:{data:{id:record.id,version:2,reconciliation:'PENDING',diagnostics:['PATH_UNRESOLVED']}}});
 expect(missionAssignmentDefinitionReadiness(await read(),path.id).allowed).toBe(false);
 const withPrereq=await executeFounderRequest(env,{method:'PUT',path:'learning/missions/'+record.id,body:{...input,prerequisiteCodeSnapshot:'QA-PREREQUISITE',expectedVersion:2},idempotencyKey:'qa-pap1206-path-prereq'},actor);
 expect(withPrereq).toMatchObject({status:200,body:{data:{id:record.id,version:3,reconciliation:'PENDING',diagnostics:['PREREQUISITE_UNRESOLVED']}}});
 expect(missionAssignmentDefinitionReadiness(await read(),path.id).allowed).toBe(false);
 const fixed=await executeFounderRequest(env,{method:'PUT',path:'learning/missions/'+record.id,body:{...input,expectedVersion:3},idempotencyKey:'qa-pap1206-path-fixed'},actor);
 expect(fixed).toMatchObject({status:200,body:{data:{id:record.id,version:4,reconciliation:'READY',diagnostics:[]}}});
 expect(missionAssignmentDefinitionReadiness(await read(),path.id)).toEqual({allowed:true,reason:null});
});
