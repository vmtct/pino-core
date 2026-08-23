import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import type { CanonicalId } from "../../../platform/ids/canonical-id";
import { createCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import type { StudentProfileId } from "../../identity/domain/student-profile";
import type { HouseMembership, HouseMembershipId } from "../domain/house-membership";

interface MembershipRow{id:string;student_id:string;joined_at:string;source_attendance_id:string;source_registration_id:string|null;created_at:string}
export interface CreateHouseMembershipFromAttendanceInput{studentId:StudentProfileId;joinedAt:string;sourceAttendanceId:CanonicalId<"attendance">;sourceRegistrationId?:CanonicalId<"registration">|null}

export class HouseMembershipService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
  async get(id:HouseMembershipId):Promise<HouseMembership|null>{const row=await this.db.prepare(`SELECT * FROM house_memberships WHERE id=?`).bind(id).first<MembershipRow>();return row?map(row):null;}
  async getForStudent(studentId:StudentProfileId):Promise<HouseMembership|null>{const row=await this.db.prepare(`SELECT * FROM house_memberships WHERE student_id=?`).bind(studentId).first<MembershipRow>();return row?map(row):null;}
  async isHouseMember(studentId:StudentProfileId):Promise<boolean>{return(await this.getForStudent(studentId))!==null;}
  async createFromQualifyingAttendance(context:RequestContext,input:CreateHouseMembershipFromAttendanceInput):Promise<HouseMembership>{canonicalInstant(input.joinedAt);const existingStudent=await this.getForStudent(input.studentId),existingAttendance=await this.byAttendance(input.sourceAttendanceId);if(existingStudent||existingAttendance)return reconcile(existingStudent,existingAttendance,input);const id=createCanonicalId<"house_membership">(this.clock().valueOf()),createdAt=this.clock().toISOString(),sourceRegistration=input.sourceRegistrationId??null,event=createAuditEvent(context,"membership.house_membership_created","house_membership",id,{studentId:input.studentId,sourceAttendanceId:input.sourceAttendanceId,sourceRegistrationId:sourceRegistration,joinedAt:input.joinedAt},undefined,createdAt);try{await new D1AtomicWriter(this.db).commit([this.db.prepare(`INSERT INTO house_memberships(id,student_id,joined_at,source_attendance_id,source_registration_id,created_at) VALUES(?,?,?,?,?,?)`).bind(id,input.studentId,input.joinedAt,input.sourceAttendanceId,sourceRegistration,createdAt),new AuditRepository(this.db).prepareAppend(event)]);}catch(error){const racedStudent=await this.getForStudent(input.studentId),racedAttendance=await this.byAttendance(input.sourceAttendanceId);if(racedStudent||racedAttendance)return reconcile(racedStudent,racedAttendance,input);if(String(error).includes("FOREIGN KEY"))notFound();throw error;}return(await this.get(id))!;}
  private async byAttendance(attendanceId:CanonicalId<"attendance">):Promise<HouseMembership|null>{const row=await this.db.prepare(`SELECT * FROM house_memberships WHERE source_attendance_id=?`).bind(attendanceId).first<MembershipRow>();return row?map(row):null;}
}
function reconcile(byStudent:HouseMembership|null,byAttendance:HouseMembership|null,input:CreateHouseMembershipFromAttendanceInput):HouseMembership{if(byStudent&&byStudent.sourceAttendanceId===input.sourceAttendanceId)return byStudent;if(byAttendance&&byAttendance.studentId!==input.studentId)throw new DomainError({code:ErrorCode.MembershipAttendanceAlreadyUsed,message:"Attendance already created another House Membership",category:"conflict",httpStatus:409});throw new DomainError({code:ErrorCode.MembershipAlreadyExists,message:"Student already has a House Membership",category:"conflict",httpStatus:409});}
function canonicalInstant(value:string):void{const parsed=Date.parse(value);if(!Number.isFinite(parsed)||new Date(parsed).toISOString()!==value)throw new DomainError({code:ErrorCode.InvalidInput,message:"Membership joined time is invalid",category:"validation",httpStatus:400});}
function notFound():never{throw new DomainError({code:ErrorCode.NotFound,message:"Student Profile was not found",category:"not_found",httpStatus:404});}
function map(row:MembershipRow):HouseMembership{return{id:parseCanonicalId<"house_membership">(row.id),studentId:parseCanonicalId<"student_profile">(row.student_id),joinedAt:row.joined_at,sourceAttendanceId:parseCanonicalId<"attendance">(row.source_attendance_id),sourceRegistrationId:row.source_registration_id?parseCanonicalId<"registration">(row.source_registration_id):null,createdAt:row.created_at};}
