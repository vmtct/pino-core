/** PAP-2175 / PLT-PERSON — read composition only; caller must authorize HO Founder. */
import { isCanonicalId } from "../platform/ids/canonical-id";
import { DomainError } from "../platform/errors/domain-error";
import { ErrorCode } from "../platform/errors/error-codes";
import type {PersonGender,PersonBirthPrecision} from "../modules/identity/domain/person";

type Row={id:string;full_name:string|null;mobile:string|null;gender:PersonGender|null;birth_year:number|null;birth_month:number|null;birth_day:number|null;birth_precision:PersonBirthPrecision;created_at:string;updated_at:string;version:number;student_id:string|null;student_name:string|null;student_status:string|null;staff_id:string|null;staff_name:string|null;staff_status:string|null;parent_id:string|null;parent_name:string|null;parent_status:string|null;guest_id:string|null;guest_name:string|null;self_id:string|null;self_status:string|null;nickname:string|null;avatar_status:string;created_actor:string|null;updated_actor:string|null};
export type PersonDirectoryQuery={q:string;after:string|null;limit:number};
function invalid():never{throw new DomainError({code:ErrorCode.InvalidInput,message:"Invalid Person directory query",category:"validation",httpStatus:400});}
export function personDirectoryQuery(value:unknown):PersonDirectoryQuery{
 if(!value||typeof value!=="object"||Array.isArray(value))invalid();
 const input=value as Record<string,unknown>;
 if(Object.keys(input).some(k=>!["q","after","limit"].includes(k)))invalid();
 const {q="",after=null,limit=25}=input;
 if(typeof q!=="string"||q.length>120||[...q].some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127))invalid();
 if(after!==null&&(typeof after!=="string"||!isCanonicalId(after)))invalid();
 if(typeof limit!=="number"||!Number.isSafeInteger(limit)||limit<1||limit>100)invalid();
 return {q:q.trim().replace(/[A-Z]/g,c=>c.toLowerCase()),after,limit};
}
const SELECT=`SELECT p.id,p.full_name,p.mobile,p.gender,p.birth_year,p.birth_month,p.birth_day,p.birth_precision,p.created_at,p.updated_at,p.version,
 s.id student_id,s.display_name student_name,s.status student_status,
 w.id staff_id,w.display_label staff_name,upper(w.status) staff_status,
 pu.id parent_id,pu.display_name parent_name,pu.status parent_status,
 g.id guest_id,g.name guest_name,
 ps.id self_id,ps.status self_status,ps.nickname,
 CASE WHEN ps.id IS NULL THEN 'SELF_MISSING'
 WHEN ps.status='ARCHIVED' THEN 'NEEDS_REPAIR'
 WHEN coalesce(lo.version,0)=0 THEN 'NOT_STARTED'
 WHEN (SELECT count(*) FROM pinoria_self_loadout_slots sl WHERE sl.self_id=ps.id AND sl.slot IN ('HAIR','FACE','OUTFIT'))=3 THEN 'READY'
 ELSE 'IN_PROGRESS' END avatar_status,
 (SELECT a.actor_id FROM audit_events a WHERE a.subject_type='person' AND a.subject_id=p.id AND a.action='identity.person_created' AND a.outcome='succeeded' AND a.actor_type='user' AND a.occurred_at=p.created_at ORDER BY a.id LIMIT 1) created_actor,
 (SELECT a.actor_id FROM audit_events a WHERE a.subject_type='person' AND a.subject_id=p.id AND a.action='identity.person_created' AND a.outcome='succeeded' AND a.actor_type='user' AND a.occurred_at=p.updated_at ORDER BY a.id LIMIT 1) updated_actor
 FROM persons p
 LEFT JOIN person_student_profile_links sl ON sl.person_id=p.id
 LEFT JOIN student_profile_identity_view s ON s.id=sl.student_profile_id
 LEFT JOIN person_staff_member_links wl ON wl.person_id=p.id
 LEFT JOIN workforce_staff_members w ON w.id=wl.staff_member_id
 LEFT JOIN person_parent_user_links pl ON pl.person_id=p.id
 LEFT JOIN parent_user_identity_view pu ON pu.id=pl.parent_user_id
 LEFT JOIN mytime_guest_identity_view g ON g.person_id=p.id
 LEFT JOIN pinoria_selfs ps ON ps.person_id=p.id
 LEFT JOIN pinoria_self_loadouts lo ON lo.self_id=ps.id`;
function project(r:Row,names:ReadonlyMap<string,string>){
 const roles=[...(r.student_id?[{kind:"STUDENT",id:r.student_id,displayName:r.student_name,status:r.student_status}]:[]),...(r.staff_id?[{kind:"STAFF",id:r.staff_id,displayName:r.staff_name,status:r.staff_status}]:[]),...(r.parent_id?[{kind:"PARENT",id:r.parent_id,displayName:r.parent_name,status:r.parent_status}]:[]),...(r.guest_id?[{kind:"GUEST",id:r.guest_id,displayName:r.guest_name,status:null}]:[])];
 return {id:r.id,displayName:r.staff_name??r.student_name??r.parent_name??r.guest_name??null,demographics:{fullName:r.full_name,mobile:r.mobile,gender:r.gender,birthYear:r.birth_year,birthMonth:r.birth_month,birthDay:r.birth_day,birthPrecision:r.birth_precision},roles,avatar:{id:r.self_id,status:r.avatar_status,selfStatus:r.self_status,nickname:r.nickname},createdAt:r.created_at,updatedAt:r.updated_at,version:r.version,createdBy:r.created_actor?names.get(r.created_actor)??null:null,updatedBy:r.updated_actor?names.get(r.updated_actor)??null:null};
}
export class HoPersonDirectoryReadService{
 constructor(private readonly db:D1Database,private readonly actorNames:(ids:readonly string[])=>Promise<ReadonlyMap<string,string>>=()=>Promise.resolve(new Map<string,string>())){}
 private async project(rows:Row[]){const ids=[...new Set(rows.flatMap(r=>[r.created_actor,r.updated_actor].filter((x):x is string=>x!==null)))];const names=ids.length?await this.actorNames(ids):new Map<string,string>();return rows.map(r=>project(r,names));}
 async page(query:PersonDirectoryQuery){
  const {q,after,limit}=personDirectoryQuery(query);
  const rows=(await this.db.prepare(SELECT+` WHERE (? IS NULL OR p.id>?) AND (?='' OR instr(p.id,?)>0 OR instr(lower(coalesce(s.display_name,'')),?)>0 OR instr(lower(coalesce(w.display_label,'')),?)>0 OR instr(lower(coalesce(pu.display_name,'')),?)>0 OR instr(lower(coalesce(g.name,'')),?)>0) ORDER BY p.id COLLATE BINARY LIMIT ?`).bind(after,after,q,q,q,q,q,q,limit+1).all<Row>()).results;
  const items=await this.project(rows.slice(0,limit));return {items,nextAfter:rows.length>limit?items.at(-1)?.id??null:null};
 }
 async detail(id:string){if(!isCanonicalId(id))invalid();const r=await this.db.prepare(SELECT+" WHERE p.id=?").bind(id).first<Row>();return r?(await this.project([r]))[0]:null;}
 async unlinkedCounts(){return await this.db.prepare(`SELECT (SELECT count(*) FROM student_profiles s WHERE s.status='ACTIVE' AND NOT EXISTS(SELECT 1 FROM person_student_profile_links l WHERE l.student_profile_id=s.id) AND NOT EXISTS(SELECT 1 FROM person_student_profile_explicit_links e WHERE e.student_profile_id=s.id)) AS students,(SELECT count(*) FROM workforce_staff_members w WHERE w.status='active' AND NOT EXISTS(SELECT 1 FROM person_staff_member_links l WHERE l.staff_member_id=w.id)) AS staff,(SELECT count(*) FROM parent_user_identity_view p WHERE p.status='ACTIVE' AND NOT EXISTS(SELECT 1 FROM person_parent_user_links l WHERE l.parent_user_id=p.id)) AS parents`).first<{students:number;staff:number;parents:number}>();}
}
