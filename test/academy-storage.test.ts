import {executeWorkforceTrainingAsPrincipal} from '../src/transport/workforce/workforce-training-transport';
import {academyResults} from '../src/transport/workforce/academy-results';
import {env} from 'cloudflare:test';
import {it,expect} from 'vitest';
import {assignStaffCenter} from './helpers/workforce-center-fixture';
import {createCanonicalId,parseCanonicalId} from '../src/platform/ids/canonical-id';
import {academy} from '../src/transport/workforce/academy';
import {revision} from '../src/modules/workforce/application/academy-engine';
import type {AccessPrincipal} from '../src/modules/access-control/domain/types';

it('isolates Staff progress by Center, rejects cross-Center access and deduplicates feedback',async()=>{
 const db=env.DB,staff=createCanonicalId<'staff_member'>(),at=new Date().toISOString();
 await db.prepare("INSERT INTO workforce_staff_members(id,display_label,status,created_at,updated_at) VALUES(?,'Academy learner','active',?,?)").bind(staff,at,at).run();
 const ids=[createCanonicalId<'center'>(),createCanonicalId<'center'>(),createCanonicalId<'center'>()];
 for(const id of ids)await db.prepare("INSERT INTO centers(id,center_key,display_name,time_zone,status,created_at,updated_at) VALUES(?,?,'Academy','Asia/Ho_Chi_Minh','active',?,?)").bind(id,'ac-'+id,at,at).run();
 const {userId,roleId}=await assignStaffCenter(db,staff,ids[0]!);
 await assignStaffCenter(db,staff,ids[1]!);
 const who:AccessPrincipal={staffMemberId:staff,userId:parseCanonicalId<'access_user'>(userId),externalProvider:'local_password',externalSubject:userId,email:'training@example.test'};
 const access={authorize:(_p:AccessPrincipal,k:string)=>{expect(['workforce.training.view_self','workforce.training.progress_self']).toContain(k);return Promise.resolve()}};
 const base={code:'AC-00',version:revision,action:'begin',rev:0};
 const call=(centerId:string,fields:Record<string,unknown>,key=crypto.randomUUID())=>academy(db,access,who,'POST',{...base,centerId,...fields},key);
 await expect(call(ids[2]!,{})).rejects.toMatchObject({httpStatus:403});
 for(const center of ids.slice(0,2)){
  const key=crypto.randomUUID();
  expect(await call(center,{},key)).toMatchObject({data:{rev:1,pos:0}});
  expect(await call(center,{},key)).toMatchObject({data:{rev:1,pos:0}});
  await expect(call(center,{})).rejects.toMatchObject({httpStatus:409});
  await expect(call(center,{rev:1,action:'start'})).rejects.toMatchObject({httpStatus:400});
  const note={action:'feedback',slideId:'overview',text:'Review'},id=crypto.randomUUID();
  await call(center,note,id);await call(center,note,id);
  expect(await db.prepare('SELECT count(*) AS n FROM workforce_academy_feedback WHERE staff_id=? AND center_id=?').bind(staff,center).first('n')).toBe(1);
 }
 // A Center-only Manager must pass both independent checks on the same Center.
 const read=(centerId:string)=>executeWorkforceTrainingAsPrincipal({...env,APP_ENV:'staging'} as Env,{method:'GET',path:'academy/results',body:{centerId}},who);
 for(const [key,domain] of [['team.bo.access','team'],['workforce.training.view','workforce']] as const){
  await db.prepare("INSERT OR IGNORE INTO access_permissions(id,permission_key,domain,display_label,description,access_kind,surface_applicability,allowed_scopes_json,created_at,updated_at) VALUES(?,?,?,'QA','QA','read','BO',?,?,?)").bind(createCanonicalId(),key,domain,JSON.stringify(['CENTER']),at,at).run();
  await db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) SELECT ?,id,? FROM access_permissions WHERE permission_key=?").bind(roleId,at,key).run();
  if(key==='team.bo.access')expect((await read(ids[0]!)).status).toBe(403);
 }
 expect((await read(ids[0]!)).status).toBe(200);
 expect((await read(ids[1]!)).status).toBe(403);
 const managerView=await academyResults(db,ids[0]!);
 expect(managerView.staff).toEqual([{staff,name:'Academy learner'}]);
 expect(managerView.results).toHaveLength(1);
 expect(managerView.results[0]).toMatchObject({staff,code:'AC-00',pos:0,attempts:[]});
 expect(managerView.modules[0]).not.toHaveProperty('slides');
 expect(managerView.results[0]).not.toHaveProperty('state_json');
 expect((await academyResults(db,ids[2]!)).results).toEqual([]);
});
