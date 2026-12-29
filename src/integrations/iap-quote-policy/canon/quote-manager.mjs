import courses from './family-catalogue.mjs';
import {validDate,earlyRenewalState,todayICT} from './payment-policy.js';
import {familyQuote} from './family-policy.mjs';
import {PROGRAMS,programPath,isLP} from './commercial-policy.mjs';
// WP2: standalone IAP in-memory CRUD. Display names are free text; no Core entity binding or persistent/public issuance.
export const demoNames=Object.freeze(['Bảo Anh (mẫu)','Minh Anh (mẫu)','Gia Anh (mẫu)','An (mẫu)','Bình (mẫu)','Chi (mẫu)']);
export const demoParents=Object.freeze(['Nguyễn An (mẫu)','Trần Bình (mẫu)','Lê Chi (mẫu)','Phạm Dung (mẫu)']);
export const pathFor=id=>courses.filter(c=>c.groupId===id).sort((a,b)=>a.position-b.position);
export const pathIds=Object.freeze([...new Set(courses.map(c=>c.groupId))]);
export const pathsForProgram=p=>pathIds.filter(id=>pathFor(id)[0]?.program===programPath(p));
export function effectiveChoiceProgram(draftProgram,choice){const p=choice?.program??draftProgram;if(p!==draftProgram&&!(isLP(p)&&isLP(draftProgram)))throw Error('Chương trình lựa chọn không hợp lệ.');return p}
const copy=v=>structuredClone(v);
const fail=(ok,msg)=>{if(!ok)throw new Error(msg)};
export const demoLearner=i=>({id:'L'+(i+1),name:demoNames[i],program:'AC',pathId:i===1?'J02':'J01',position:i===1?3:1,earlyRenewal:i===0,earlyRenewalDeadline:i===0?'2026-12-11':'',start:'2026-12-12',end:'2027-02-28',weekdays:[6,0]});
export function demoDraft(count=1){fail([1,2,3].includes(count),'Chọn 1–3 học viên.');return {id:null,parentName:demoParents[0],firstDue:'2026-12-11',asOf:'2026-12-10',sameFamily:true,learners:Array.from({length:count},(_,i)=>demoLearner(i))}}
export const NAME_MAX_LENGTH=160;
export function normalizeQuoteName(value,label='Tên'){
 fail(typeof value==='string',label+' không hợp lệ.');
 const name=value.normalize('NFC').trim();
 fail(name.length>0&&name.length<=NAME_MAX_LENGTH&&!/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(name),label+' phải có từ 1–160 ký tự, không xuống dòng.');
 return name
}
// Real draft fields are not inherited from the fixed synthetic demo. Staff supplies actual dates and renewal eligibility.
export function newDraft(count=1,now=new Date()){fail([1,2,3].includes(count),'Chọn 1–3 học viên.');const day=todayICT(now);return {id:null,parentName:'',firstDue:day,asOf:day,sameFamily:true,learners:Array.from({length:count},(_,i)=>newLearner(i))}}
export function newLearner(index){fail(Number.isInteger(index)&&index>=0&&index<3,'Chọn 1–3 học viên.');return {id:'L'+(index+1),name:'',program:'AC',pathId:'J01',position:1,earlyRenewal:false,earlyRenewalDeadline:'',start:'',end:'',weekdays:[]}}
function exactKeys(x,keys){return x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k))}
export function validateDraft(d){
 fail(exactKeys(d,['id','parentName','firstDue','asOf','sameFamily','learners']),'Dữ liệu báo giá không hợp lệ.');
 fail(d.id===null||/^Q-[0-9]+$/.test(d.id),'Mã báo giá không hợp lệ.');
 const parentName=normalizeQuoteName(d.parentName,'Tên phụ huynh');
 fail(Array.isArray(d.learners)&&[1,2,3].includes(d.learners.length),'Chọn 1–3 học viên.');
 fail(typeof d.sameFamily==='boolean'&&(d.learners.length===1||d.sameFamily),'Xác nhận cùng gia đình trước khi lưu.');
 fail(validDate(d.firstDue)&&d.firstDue<='9999-10-02'&&validDate(d.asOf),'Ngày thanh toán không hợp lệ.');
 const ids=new Set(),normalizedLearners=[];
 for(const l of d.learners){
  fail(exactKeys(l,['id','name','program','pathId','position','earlyRenewal','earlyRenewalDeadline','start','end','weekdays']),'Dữ liệu học viên không hợp lệ.');
  fail(/^L[123]$/.test(l.id)&&!ids.has(l.id),'Trùng mã học viên.');ids.add(l.id);
  const name=normalizeQuoteName(l.name,'Tên học viên '+l.id.slice(1));
  fail(Object.hasOwn(PROGRAMS,l.program),'Chương trình không hợp lệ.');
  const cs=pathFor(l.pathId);fail(pathsForProgram(l.program).includes(l.pathId)&&Number.isInteger(l.position)&&l.position>=1&&l.position<=cs.length&&cs.length===(l.program==='PH'?8:4)&&(!isLP(l.program)||l.position===1),'Hành trình hoặc khóa kế tiếp không hợp lệ.');
  fail(typeof l.earlyRenewal==='boolean'&&typeof l.earlyRenewalDeadline==='string'&&(!l.earlyRenewalDeadline||validDate(l.earlyRenewalDeadline))&&earlyRenewalState(l.earlyRenewal,l.earlyRenewalDeadline,d.asOf)!=='invalid','Vui lòng chọn hạn chót hợp lệ cho '+l.name+'.');
  fail(typeof l.start==='string'&&typeof l.end==='string'&&Array.isArray(l.weekdays)&&l.weekdays.every(x=>Number.isInteger(x)&&x>=0&&x<=6)&&new Set(l.weekdays).size===l.weekdays.length,'Lịch học không hợp lệ.');
  fail(!(l.start||l.end||l.weekdays.length)||(validDate(l.start)&&validDate(l.end)&&l.end>=l.start&&l.weekdays.length>0),'Lịch học chưa hợp lệ của '+l.name+'.');
  normalizedLearners.push({...l,name});
 }
 return copy({...d,parentName,learners:normalizedLearners})
}
// Only complete selections for the exact current revision may project a total.
export function quotePreviewTotal(record,cached){
 if(!record||!cached||cached.snap?.id!==record.id||cached.recordVersion!==record.version||!Array.isArray(cached.selection)||cached.selection.length!==record.draft.learners.length||!cached.selection.every(Boolean))return null;
 try{
  const d=record.draft,q=familyQuote({learners:d.learners.map((l,i)=>({...l,courseIds:pathFor(l.pathId).map(c=>c.id),...{program:effectiveChoiceProgram(l.program,cached.selection[i]),courseCount:cached.selection[i].courseCount,installments:cached.selection[i].installments,benefit:cached.selection[i].benefit??'standard'}})),firstDue:d.firstDue,asOf:d.asOf});
  if(record.sealed&&(!cached.lockedQuote||cached.lockedQuote.total!==q.total))return null;
  return q.total;
 }catch{return null}
}
export function createQuoteStore(){
 const records=new Map();let sequence=2665;
 function get(id){const r=records.get(id);fail(r,'Báo giá không tồn tại.');return r}
 function writable(id,version){const r=get(id);fail(r.version===version,'Phiên bản báo giá đã thay đổi.');fail(!r.sealed,'Báo giá đã báo thanh toán; tạo báo giá mới thay vì sửa/xóa.');return r}
 return Object.freeze({
  list:()=>[...records.values()].map(copy).reverse(),
  read:id=>copy(get(id)),
  create:d=>{const clean=validateDraft(d);fail(clean.id===null,'Báo giá mới không có mã cũ.');const id='Q-'+sequence++;const r={id,version:1,sealed:false,draft:{...clean,id}};records.set(id,r);return copy(r)},
  update:(id,version,d)=>{const old=writable(id,version),clean=validateDraft(d);fail(clean.id===id,'Không thể đổi mã báo giá.');if(JSON.stringify(clean)===JSON.stringify(old.draft))return copy(old);const r={id,version:version+1,sealed:false,draft:clean};records.set(id,r);return copy(r)},
  remove:(id,version)=>{writable(id,version);records.delete(id)},
  seal:(id,version)=>{const r=get(id);fail(r.version===version,'Phiên bản báo giá đã thay đổi.');r.sealed=true;return copy(r)}
 })
}
