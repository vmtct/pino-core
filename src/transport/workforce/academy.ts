import { academyTags } from '../../modules/global-tags/application/academy-tags';
import type {AccessService} from '../../modules/access-control/application/access-service';
import type {AccessPrincipal} from '../../modules/access-control/domain/types';
import {StaffCenterAssignmentReader} from '../../modules/access-control/application/staff-center-assignment';
import {parseCanonicalId} from '../../platform/ids/canonical-id';
import {DomainError} from '../../platform/errors/domain-error';
import {ErrorCode} from '../../platform/errors/error-codes';
import {apply,courses,expire,initial,InvalidAction,project,revision,type RecordState} from '../../modules/workforce/application/academy-engine';

function invalid(message:string):never{
 throw new DomainError({code:ErrorCode.InvalidInput,message,httpStatus:400,category:'validation'});
}
function conflict():never{
 throw new DomainError({code:ErrorCode.Conflict,message:'Phiên học đã thay đổi. Hãy tải lại.',httpStatus:409,category:'conflict'});
}
export async function academy(db:D1Database,access:Pick<AccessService,"authorize">,principal:AccessPrincipal,method:string,input:Record<string,unknown>,key?:string){
 const staff=principal.staffMemberId;
 if(!staff||principal.externalProvider==='support'||input.staffId!==undefined)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:'Yêu cầu tài khoản nhân viên.',httpStatus:403,category:'forbidden'});
 const center=parseCanonicalId<'center'>(typeof input.centerId==='string'?input.centerId:'');
 const target={targetStaffMemberId:staff,centerId:center};
 await new StaffCenterAssignmentReader(db).require(staff,center,new Date().toISOString());
 await access.authorize(principal,'workforce.training.view_self',target);
 const now=Date.now();
 if(method==='GET'&&!input.code){
  const rows=await db.prepare('SELECT module_code,state_json FROM workforce_academy_progress WHERE staff_id=? AND center_id=? AND content_revision=?').bind(staff,center,revision).all<{module_code:string;state_json:string}>();
  const tag=await academyTags(db);
  return {data:courses.map(c=>{
   const row=rows.results.find(r=>r.module_code===c.code);
   const s:RecordState=row?JSON.parse(row.state_json) as RecordState:initial(0);
   return {code:c.code,trainingTag:tag(c.code),title:c.title,summary:c.summary,version:revision,total:c.slides.length,pos:s.pos,passed:s.results.some(r=>r.passed),testing:!!s.exam};
  })};
 }
 const c=courses.find(x=>x.code===input.code);
 if(!c)invalid('Không tìm thấy học phần.');
 const args=[center,staff,c.code,revision];
 const row=await db.prepare('SELECT state_json,revision FROM workforce_academy_progress WHERE center_id=? AND staff_id=? AND module_code=? AND content_revision=?').bind(...args).first<{state_json:string;revision:number}>();
 const s:RecordState=row?JSON.parse(row.state_json) as RecordState:initial(0);
 const rev=row?.revision??0;
 if(method==='GET'){
  expire(c,s,now);
  return {data:project(c,s,rev,now)};
 }
 if(method!=='POST'||!key||!/^[a-z0-9-]{16,80}$/i.test(key))invalid('Thiếu mã yêu cầu.');
 await access.authorize(principal,'workforce.training.progress_self',target);
 if(input.version!==revision)conflict();
 if(input.action==='feedback'){
  const id=input.slideId,msg=typeof input.text==='string'?input.text.trim():'';
  if(typeof id!=='string'||!msg||msg.length>3000||!(c.slides.some(x=>x.id===id)||id==='overview'||id==='result'||/^exam:[0-9]$/.test(id)))invalid('Kiểm tra nội dung câu hỏi.');
  await db.prepare('INSERT INTO workforce_academy_feedback(center_id,staff_id,request_id,module_code,content_revision,slide_id,message,created_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(center_id,staff_id,request_id) DO NOTHING').bind(center,staff,key,c.code,revision,id,msg,now).run();
  return {data:{received:true}};
 }
 if(s.last===key)return {data:project(c,s,rev,now)};
 if(input.rev!==rev)conflict();
 // Materialize expired results before a new attempt. Late answers cannot change them.
 const expired=expire(c,s,now);
 try{if(!expired||input.action==='start')apply(c,s,input,now)}catch(e){if(e instanceof InvalidAction)invalid(e.message);throw e}
 s.last=key;
 const result=row?await db.prepare('UPDATE workforce_academy_progress SET state_json=?,updated_at=?,revision=revision+1 WHERE center_id=? AND staff_id=? AND module_code=? AND content_revision=? AND revision=?').bind(JSON.stringify(s),now,...args,rev).run():
 await db.prepare('INSERT INTO workforce_academy_progress(center_id,staff_id,module_code,content_revision,revision,state_json,updated_at) VALUES(?,?,?,?,1,?,?) ON CONFLICT DO NOTHING').bind(...args,JSON.stringify(s),now).run();
 if(result.meta.changes!==1)conflict();
 return {data:project(c,s,rev+1,now)};
}
