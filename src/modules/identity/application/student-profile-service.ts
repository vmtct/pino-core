import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { createCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { enrichBirthProfile, studentDisplayName, validateBirthProfile, type StudentBirthPrecision, type StudentBirthProfile, type StudentGender, type StudentProfile, type StudentProfileId, type StudentStatus } from "../domain/student-profile";
import { conditionalIdentityAudit, identityAudit, identityNotFound, identityStale, mapIdentityError } from "./identity-support";
import { normalizePersonMobile, preparePersonBootstrap } from "./person-actor-bootstrap";

interface StudentRow{id:string;gender?:StudentGender|null;display_name:string;birth_year:number|null;birth_month:number|null;birth_day:number|null;birth_precision:StudentBirthPrecision;status:StudentStatus;source_registration_id:string|null;created_at:string;updated_at:string;version:number}
interface PersonMobileRow{id:string;mobile:string|null;version:number}
export interface CreateStudentProfileInput{displayName:string;mobile?:string|null;birthYear:number|null;birthMonth:number|null;birthDay:number|null;birthPrecision:StudentBirthPrecision;sourceRegistrationId?:CanonicalId<"registration">|null}
export interface UpdateStudentProfileInput{displayName:string;status:StudentStatus;expectedVersion:number}
export interface UpdateStudentNameInCenterInput{displayName:string;expectedVersion:number;centerId:CanonicalId<"center">}
export interface EnrichStudentBirthProfileInput{birthYear:number;birthMonth:number;birthDay:number;expectedVersion:number}
export interface UpdateStudentBirthProfileInCenterInput extends StudentBirthProfile{expectedVersion:number;centerId:CanonicalId<"center">}

export class StudentProfileService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
  async get(id:StudentProfileId):Promise<StudentProfile|null>{const row=await this.db.prepare(`SELECT * FROM student_profiles WHERE id=?`).bind(id).first<StudentRow>();return row?map(row):null;}
  async mobileForStudent(id:StudentProfileId):Promise<string|null>{const row=await this.personMobileRow(id);return row?.mobile??null;}
  async updateMobileInCenter(context:RequestContext,id:StudentProfileId,input:{mobile:string|null;expectedVersion:number;centerId:CanonicalId<"center">}):Promise<StudentProfile&{mobile:string|null}>{
    const current=await this.get(id);
    if(!current)identityNotFound("Student Profile");
    if(current.version!==input.expectedVersion)identityStale("Student Profile");
    if(current.status==="ARCHIVED")throw new DomainError({code:ErrorCode.Conflict,message:"Archived Student cannot be edited",category:"conflict",httpStatus:409});
    const affiliation=await this.db.prepare("SELECT 1 AS ok FROM student_center_affiliations WHERE student_profile_id=? AND center_id=? LIMIT 1").bind(id,input.centerId).first<{ok:number}>();
    if(!affiliation)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Student is not affiliated with the authorized Center",category:"forbidden",httpStatus:403});
    const person=await this.personMobileRow(id);
    if(!person)throw new DomainError({code:ErrorCode.Conflict,message:"Student does not have an explicit Person link",category:"conflict",httpStatus:409});
    const mobile=normalizePersonMobile(input.mobile);
    if(mobile===person.mobile)return{...current,mobile};
    const at=this.clock().toISOString();
    const personEvent=identityAudit(context,"identity.person_mobile_updated","person",parseCanonicalId<"person">(person.id),{sourceType:"STUDENT",sourceId:id,changedFields:["mobile"]},at);
    const studentEvent=identityAudit(context,"identity.student_updated","student_profile",id,{changedFields:["mobile"],centerId:input.centerId},at);
    let result:D1Result[];
    try{
      result=await new D1AtomicWriter(this.db).commit([
        this.db.prepare("UPDATE persons SET mobile=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM student_profiles s WHERE s.id=? AND s.version=? AND s.status!='ARCHIVED' AND EXISTS(SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=s.id AND a.center_id=?))").bind(mobile,at,person.id,person.version,id,input.expectedVersion,input.centerId),
        conditionalIdentityAudit(this.db,personEvent,"changes()=1",[]),
        this.db.prepare("UPDATE student_profiles SET updated_at=?,version=version+1 WHERE id=? AND version=? AND status!='ARCHIVED' AND EXISTS(SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=student_profiles.id AND a.center_id=?) AND EXISTS(SELECT 1 FROM persons p WHERE p.id=? AND p.mobile IS ? AND p.version=?)").bind(at,id,input.expectedVersion,input.centerId,person.id,mobile,person.version+1),
        conditionalIdentityAudit(this.db,studentEvent,"changes()=1",[]),
      ]);
    }catch(error){mapIdentityError(error);}
    if(result[0]?.meta?.changes!==1||result[2]?.meta?.changes!==1)identityStale("Student Profile");
    return{...await this.requireUpdated(id,input.expectedVersion+1),mobile};
  }
  private async personMobileRow(id:StudentProfileId):Promise<PersonMobileRow|null>{
    return this.db.prepare("SELECT p.id,p.mobile,p.version FROM person_student_profile_links l JOIN persons p ON p.id=l.person_id WHERE l.student_profile_id=? UNION ALL SELECT p.id,p.mobile,p.version FROM person_student_profile_explicit_links l JOIN persons p ON p.id=l.person_id WHERE l.student_profile_id=? LIMIT 1").bind(id,id).first<PersonMobileRow>();
  }
  async create(context:RequestContext,input:CreateStudentProfileInput):Promise<StudentProfile>{
    const birth=validateBirthProfile(input,this.clock().getUTCFullYear()),displayName=studentDisplayName(input.displayName),id=createCanonicalId<"student_profile">(this.clock().valueOf()),at=this.clock().toISOString(),source=input.sourceRegistrationId??null;
    const person=preparePersonBootstrap(this.db,context,{kind:"STUDENT",actorId:id},at,normalizePersonMobile(input.mobile));
    try{await new D1AtomicWriter(this.db).commit([this.db.prepare(`INSERT INTO student_profiles(id,display_name,birth_year,birth_month,birth_day,birth_precision,status,source_registration_id,created_at,updated_at,version) VALUES(?,?,?,?,?,?,'ACTIVE',?,?,?,1)`).bind(id,displayName,birth.birthYear,birth.birthMonth,birth.birthDay,birth.birthPrecision,source,at,at),new AuditRepository(this.db).prepareAppend(identityAudit(context,"identity.student_created","student_profile",id,{birthPrecision:birth.birthPrecision,sourceRegistrationId:source},at)),...person.statements]);}catch(error){mapIdentityError(error);}return(await this.get(id))!;
  }
  async update(context:RequestContext,id:StudentProfileId,input:UpdateStudentProfileInput):Promise<StudentProfile>{const current=await this.get(id);if(!current)identityNotFound("Student Profile");if(current.version!==input.expectedVersion)identityStale("Student Profile");const displayName=studentDisplayName(input.displayName),at=this.clock().toISOString(),event=identityAudit(context,"identity.student_updated","student_profile",id,{changedFields:["displayName","status"],beforeStatus:current.status,afterStatus:input.status},at);try{await new D1AtomicWriter(this.db).commit([this.db.prepare(`UPDATE student_profiles SET display_name=?,status=?,updated_at=?,version=version+1 WHERE id=? AND version=?`).bind(displayName,input.status,at,id,input.expectedVersion),conditionalIdentityAudit(this.db,event,`EXISTS(SELECT 1 FROM student_profiles WHERE id=? AND version=?)`,[id,input.expectedVersion+1])]);}catch(error){mapIdentityError(error);}return this.requireUpdated(id,input.expectedVersion+1);}
  // Center edits rely on current affiliation, never historical Enrollment.
  async updateNameInCenter(context:RequestContext,id:StudentProfileId,input:UpdateStudentNameInCenterInput):Promise<StudentProfile>{
    return this.updateFieldInCenter(context,id,input,{field:"displayName",column:"display_name",value:studentDisplayName(input.displayName)});
  }
  async updateGenderInCenter(context:RequestContext,id:StudentProfileId,input:{gender:StudentGender;expectedVersion:number;centerId:CanonicalId<"center">}):Promise<StudentProfile>{
    return this.updateFieldInCenter(context,id,input,{field:"gender",column:"gender",value:input.gender});
  }
  async updateBirthProfileInCenter(context:RequestContext,id:StudentProfileId,input:UpdateStudentBirthProfileInCenterInput):Promise<StudentProfile>{
    const current=await this.get(id);
    if(!current)identityNotFound("Student Profile");
    if(current.version!==input.expectedVersion)identityStale("Student Profile");
    const affiliation=await this.db.prepare("SELECT center_id FROM student_center_affiliations WHERE student_profile_id=?").bind(id).first<{center_id:string}>();
    if(affiliation?.center_id!==input.centerId)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Student is not affiliated with the authorized Center",category:"forbidden",httpStatus:403});
    if(current.status==="ARCHIVED")throw new DomainError({code:ErrorCode.Conflict,message:"Archived Student cannot be edited",category:"conflict",httpStatus:409});
    const birth=validateBirthProfile(input,this.clock().getUTCFullYear()),at=this.clock().toISOString();
    const event=identityAudit(context,"identity.student_updated","student_profile",id,{changedFields:["birthYear","birthMonth","birthDay","birthPrecision"],centerId:input.centerId,birthPrecision:birth.birthPrecision},at);
    let result:D1Result[];
    try{
      result=await new D1AtomicWriter(this.db).commit([
        this.db.prepare("INSERT INTO student_birth_correction_intents(student_profile_id,center_id,expected_version,birth_year,birth_month,birth_day,birth_precision) VALUES(?,?,?,?,?,?,?)").bind(id,input.centerId,input.expectedVersion,birth.birthYear,birth.birthMonth,birth.birthDay,birth.birthPrecision),
        this.db.prepare("UPDATE student_profiles SET birth_year=?,birth_month=?,birth_day=?,birth_precision=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND status!='ARCHIVED' AND EXISTS(SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=? AND a.center_id=?)").bind(birth.birthYear,birth.birthMonth,birth.birthDay,birth.birthPrecision,at,id,input.expectedVersion,id,input.centerId),
        conditionalIdentityAudit(this.db,event,"changes()=1",[]),
        this.db.prepare("DELETE FROM student_birth_correction_intents WHERE student_profile_id=? AND expected_version=?").bind(id,input.expectedVersion),
      ]);
    }catch(error){mapIdentityError(error);}
    if(result[1]?.meta?.changes!==1||result[2]?.meta?.changes!==1)identityStale("Student Profile");
    return this.requireUpdated(id,input.expectedVersion+1);
  }
  private async updateFieldInCenter(context:RequestContext,id:StudentProfileId,input:{expectedVersion:number;centerId:CanonicalId<"center">},change:{field:"displayName";column:"display_name";value:string}|{field:"gender";column:"gender";value:StudentGender}):Promise<StudentProfile>{
    const current=await this.get(id);
    if(!current)identityNotFound("Student Profile");
    if(current.version!==input.expectedVersion)identityStale("Student Profile");
    const affiliation=await this.db.prepare("SELECT center_id FROM student_center_affiliations WHERE student_profile_id=?").bind(id).first<{center_id:string}>();
    if(affiliation?.center_id!==input.centerId)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Student is not affiliated with the authorized Center",category:"forbidden",httpStatus:403});
    if(current.status==="ARCHIVED")throw new DomainError({code:ErrorCode.Conflict,message:change.field==="displayName"?"Archived Student cannot be renamed":"Archived Student cannot be edited",category:"conflict",httpStatus:409});
    const at=this.clock().toISOString();
    const event=identityAudit(context,"identity.student_updated","student_profile",id,{changedFields:[change.field],centerId:input.centerId},at);
    let result:D1Result[];
    try{
      result=await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`UPDATE student_profiles SET ${change.column}=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND status!='ARCHIVED' AND EXISTS(SELECT 1 FROM student_center_affiliations a WHERE a.student_profile_id=? AND a.center_id=?)`).bind(change.value,at,id,input.expectedVersion,id,input.centerId),
        // SQLite changes() refers only to the preceding UPDATE within this D1 batch transaction.
        conditionalIdentityAudit(this.db,event,"changes()=1",[]),
      ]);
    }catch(error){mapIdentityError(error);}
    if(result[0]?.meta?.changes!==1||result[1]?.meta?.changes!==1)identityStale("Student Profile");
    return this.requireUpdated(id,input.expectedVersion+1);
  }
  async enrichBirthPrecision(context:RequestContext,id:StudentProfileId,input:EnrichStudentBirthProfileInput):Promise<StudentProfile>{const current=await this.get(id);if(!current)identityNotFound("Student Profile");if(current.version!==input.expectedVersion)identityStale("Student Profile");const birth=enrichBirthProfile(current,input,this.clock().getUTCFullYear()),at=this.clock().toISOString(),event=identityAudit(context,"identity.student_updated","student_profile",id,{changedFields:["birthYear","birthMonth","birthDay","birthPrecision"],birthPrecision:"FULL_DATE"},at);try{await new D1AtomicWriter(this.db).commit([this.db.prepare(`UPDATE student_profiles SET birth_year=?,birth_month=?,birth_day=?,birth_precision='FULL_DATE',updated_at=?,version=version+1 WHERE id=? AND version=? AND birth_precision IN ('UNKNOWN','YEAR_ONLY','YEAR_MONTH') AND (birth_year IS NULL OR birth_year=?) AND (birth_precision IN ('UNKNOWN','YEAR_ONLY') OR birth_month=?)`).bind(birth.birthYear,birth.birthMonth,birth.birthDay,at,id,input.expectedVersion,input.birthYear,input.birthMonth),conditionalIdentityAudit(this.db,event,`EXISTS(SELECT 1 FROM student_profiles WHERE id=? AND version=? AND birth_precision='FULL_DATE')`,[id,input.expectedVersion+1])]);}catch(error){mapIdentityError(error);}return this.requireUpdated(id,input.expectedVersion+1);}
  private async requireUpdated(id:StudentProfileId,version:number):Promise<StudentProfile>{const updated=await this.get(id);if(!updated)identityNotFound("Student Profile");if(updated.version!==version)identityStale("Student Profile");return updated;}
}
function map(row:StudentRow):StudentProfile{return{id:parseCanonicalId<"student_profile">(row.id),displayName:row.display_name,gender:row.gender??null,birthYear:row.birth_year,birthMonth:row.birth_month,birthDay:row.birth_day,birthPrecision:row.birth_precision,status:row.status,sourceRegistrationId:row.source_registration_id?parseCanonicalId<"registration">(row.source_registration_id):null,createdAt:row.created_at,updatedAt:row.updated_at,version:row.version};}
