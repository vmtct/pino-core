import type { RequestContext } from "../../../app/request-context";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { normalizeParentContact, parentDisplayName, type ParentContactIdentifier, type ParentContactIdentifierId, type ParentContactIdentifierType, type ParentUser, type ParentUserId, type ParentUserStatus } from "../domain/parent-user";
import { conditionalIdentityAudit, identityAudit, identityNotFound, identityStale, mapIdentityError } from "./identity-support";
import { ParentDetailReadService } from "./parent-detail-read-service";
import { normalizePersonMobile, preparePersonBootstrap } from "./person-actor-bootstrap";

interface ParentRow{id:string;person_id:string|null;person_version:number|null;display_name:string|null;status:ParentUserStatus;created_at:string;updated_at:string;version:number}
interface ContactRow{id:string;parent_user_id:string;identifier_type:ParentContactIdentifierType;normalized_value:string;is_primary:number;verified_at:string|null;created_at:string;retired_at:string|null}
export interface ParentContactInput{identifierType:ParentContactIdentifierType;value:string;isPrimary?:boolean;verified?:boolean}
export interface ParentSearchResult{parent:ParentUser;contacts:ParentContactIdentifier[];contactChannels?: Array<{id:string;type:"FACEBOOK"|"ZALO";value:string}>}

export interface StandaloneParentCreateInput {
  displayName: string;
  contacts: readonly ParentContactInput[];
  initiatedForCenterId: string;
  idempotencyKeyHash: string;
  requestFingerprint: string;
}
export interface StandaloneParentCreateResult {
  parentUserId: ParentUserId;
  version: 1;
  createdContactIdentifierIds: ParentContactIdentifierId[];
  directoryVisibility: "CENTER_VISIBLE";
}

export class ParentUserService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}

  // PAP-1725: BO Standalone Create grants a scoped administrative Parent-Center
  // affiliation; it never invents a Guardian/student or verified-contact proof.
  async createStandalone(context:RequestContext,input:StandaloneParentCreateInput):Promise<StandaloneParentCreateResult>{
    const scope="identity.parent_user.create";
    const replay=async():Promise<StandaloneParentCreateResult|null>=>{
      const row=await this.db.prepare("SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=? LIMIT 1")
        .bind(scope,input.idempotencyKeyHash).first<{request_fingerprint:string;result_json:string}>();
      if(!row)return null;
      if(row.request_fingerprint!==input.requestFingerprint)throw new DomainError({code:ErrorCode.Conflict,message:"Parent Create idempotency key was reused for another request",category:"conflict",httpStatus:409});
      return JSON.parse(row.result_json) as StandaloneParentCreateResult;
    };
    const previous=await replay();
    if(previous)return previous;
    const displayName=parentDisplayName(input.displayName);
    if(!displayName||!Array.isArray(input.contacts)||input.contacts.length===0||input.contacts.length>5){
      throw new DomainError({code:ErrorCode.InvalidInput,message:"Parent Create requires a name and 1–5 contacts",category:"validation",httpStatus:400});
    }
    // Transport already authorizes the selected Center. Check its active status
    // before any atomic Parent write, including direct service calls.
    const selectedCenter=await this.db.prepare("SELECT id FROM centers WHERE id=? AND status='active' LIMIT 1")
      .bind(input.initiatedForCenterId).first<{id:string}>();
    if(!selectedCenter)throw new DomainError({code:ErrorCode.NotFound,message:"Selected active Center was not found",category:"not_found",httpStatus:404});
    const at=this.clock().toISOString(),parentUserId=createCanonicalId<"parent_user">(this.clock().valueOf());
    const actorId=context.actor?.actorType==="user"?context.actor.actorId:null;
    const contactStatements=(input.contacts as readonly ParentContactInput[]).map(contact=>this.contactInsertStatements(context,parentUserId,{...contact,verified:false},at));
    const primaryPhones = (input.contacts as readonly ParentContactInput[]).filter((contact: ParentContactInput) => contact.identifierType === "PHONE" && contact.isPrimary === true);
    if (primaryPhones.length > 1) {
      throw new DomainError({code:ErrorCode.InvalidInput,message:"Parent Create accepts only one primary phone",category:"validation",httpStatus:400});
    }
    const primaryPhone = primaryPhones[0];
    // The primary contact remains the compatibility identifier for Parent PIN auth.
    const mobile = primaryPhone ? normalizeParentContact("PHONE", primaryPhone.value) : null;
    const result:StandaloneParentCreateResult={parentUserId,version:1,createdContactIdentifierIds:contactStatements.map(c=>c.id),directoryVisibility:"CENTER_VISIBLE"};
    const statements:D1PreparedStatement[]=[
      this.db.prepare("INSERT INTO parent_users(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)").bind(parentUserId,at,at),
      this.db.prepare("INSERT INTO parent_center_affiliations(parent_user_id,center_id,status,source,source_reference,assigned_at,assigned_by_user_id) VALUES(?,?,'ACTIVE','BO_STANDALONE_CREATE',?,?,?)")
        .bind(parentUserId,input.initiatedForCenterId,input.idempotencyKeyHash,at,actorId),
      new AuditRepository(this.db).prepareAppend(identityAudit(context,"identity.parent_center_affiliation_created","parent_user",parentUserId,{centerId:input.initiatedForCenterId,source:"BO_STANDALONE_PARENT_CREATE"},at)),
      new AuditRepository(this.db).prepareAppend(identityAudit(context,"identity.parent_user_created","parent_user",parentUserId,{source:"BO_STANDALONE_PARENT_CREATE",initiatedForCenterId:input.initiatedForCenterId},at)),
      ...contactStatements.flatMap(contact=>contact.statements),
      ...preparePersonBootstrap(this.db,context,{kind:"PARENT",actorId:parentUserId},at,mobile,{fullName:displayName}).statements,
      this.db.prepare("INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)")
        .bind(createCanonicalId<"command_receipt">(),scope,input.idempotencyKeyHash,input.requestFingerprint,parentUserId,JSON.stringify(result),at),
    ];
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(error){
      const raced=await replay();
      if(raced)return raced;
      mapIdentityError(error);
    }
    const parent=await this.get(parentUserId);
    if(!parent||parent.status!=="ACTIVE"||parent.version!==1){
      throw new DomainError({code:ErrorCode.Conflict,message:"Parent Create readback was incomplete",category:"conflict",httpStatus:409});
    }
    return result;
  }
  async get(id:ParentUserId):Promise<ParentUser|null>{const row=await this.db.prepare(`SELECT * FROM parent_user_identity_view WHERE id=?`).bind(id).first<ParentRow>();return row?mapParent(row):null;}
  async create(context:RequestContext,input:{displayName?:string|null;contacts?:readonly ParentContactInput[]}):Promise<ParentUser>{
    const id=createCanonicalId<"parent_user">(this.clock().valueOf()),at=this.clock().toISOString(),displayName=parentDisplayName(input.displayName);
    const primaryPhones=(input.contacts??[]).filter((contact:ParentContactInput)=>contact.identifierType==="PHONE"&&contact.isPrimary===true);
    if(primaryPhones.length>1)throw new DomainError({code:ErrorCode.InvalidInput,message:"Parent Create accepts only one primary phone",category:"validation",httpStatus:400});
    const mobile=primaryPhones[0]?normalizeParentContact("PHONE",primaryPhones[0].value):null;
    const statements:D1PreparedStatement[]=[
      this.db.prepare(`INSERT INTO parent_users(id,status,created_at,updated_at,version) VALUES(?,'ACTIVE',?,?,1)`).bind(id,at,at),
      new AuditRepository(this.db).prepareAppend(identityAudit(context,"identity.parent_user_created","parent_user",id,{},at)),
      ...preparePersonBootstrap(this.db,context,{kind:"PARENT",actorId:id},at,mobile,{fullName:displayName}).statements,
    ];
    for(const contact of input.contacts??[])statements.push(...this.contactInsertStatements(context,id,contact,at).statements);
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(error){mapIdentityError(error);}
    return(await this.get(id))!;
  }
  async update(context:RequestContext,id:ParentUserId,input:{displayName?:string|null;status:ParentUserStatus;expectedVersion:number}):Promise<ParentUser>{
    const row=await this.db.prepare("SELECT * FROM parent_user_identity_view WHERE id=?").bind(id).first<ParentRow>();
    if(!row)identityNotFound("Parent User");
    const current=mapParent(row);
    if(current.version!==input.expectedVersion)identityStale("Parent User");
    const displayName=input.displayName===undefined?current.displayName:parentDisplayName(input.displayName);
    const nameChanged=displayName!==current.displayName;
    const at=this.clock().toISOString();
    const parentEvent=identityAudit(context,"identity.parent_user_updated","parent_user",id,{beforeStatus:current.status,afterStatus:input.status,changedFields:nameChanged?["displayName","status"]:["status"]},at);
    const statements:D1PreparedStatement[]=[];
    if(nameChanged){
      if(!row.person_id||row.person_version===null)throw new DomainError({code:ErrorCode.Conflict,message:"Parent does not have an explicit Person link",category:"conflict",httpStatus:409});
      const personEvent=identityAudit(context,"identity.person_demographics_updated","person",parseCanonicalId<"person">(row.person_id),{sourceType:"PARENT",sourceId:id,changedFields:["fullName"]},at);
      statements.push(
        this.db.prepare("UPDATE persons SET full_name=?,updated_at=?,version=version+1 WHERE id=? AND version=?").bind(displayName,at,row.person_id,row.person_version),
        conditionalIdentityAudit(this.db,personEvent,"changes()=1",[]),
      );
    }
    if(nameChanged){
      statements.push(
        this.db.prepare("UPDATE parent_users SET status=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM person_parent_user_links l JOIN persons p ON p.id=l.person_id WHERE l.parent_user_id=parent_users.id AND l.person_id=? AND p.version=?)").bind(input.status,at,id,input.expectedVersion,row.person_id,row.person_version!+1),
        conditionalIdentityAudit(this.db,parentEvent,"changes()=1",[]),
      );
    }else{
      statements.push(
        this.db.prepare("UPDATE parent_users SET status=?,updated_at=?,version=version+1 WHERE id=? AND version=?").bind(input.status,at,id,input.expectedVersion),
        conditionalIdentityAudit(this.db,parentEvent,"changes()=1",[]),
      );
    }
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(error){mapIdentityError(error);}
    const updated=await this.get(id);
    if(!updated||updated.version!==input.expectedVersion+1)identityStale("Parent User");
    return updated;
  }
  // PAP-1763 / SCH-PARENTS-GUARDIANS FSG5: name-only Center edit, never status/contact/Guardian.
  async updateNameInCenter(context: RequestContext, id: ParentUserId, input: { displayName: string; expectedVersion: number; centerId: CanonicalId<"center"> }): Promise<ParentUser> {
    const at = this.clock().toISOString();
    const scoped = await new ParentDetailReadService(this.db).detail({ parentId: id, centerIds: [input.centerId], auditAuthorized: false, now: at });
    if (!scoped) throw new DomainError({ code: ErrorCode.AccessPermissionDenied, message: "Parent is not visible in authorized Center", category: "forbidden", httpStatus: 403 });
    const row = await this.db.prepare("SELECT * FROM parent_user_identity_view WHERE id=?").bind(id).first<ParentRow>();
    if (!row) identityNotFound("Parent User");
    const current = mapParent(row);
    if (current.version !== input.expectedVersion) identityStale("Parent User");
    if (current.status !== "ACTIVE") throw new DomainError({ code: ErrorCode.Conflict, message: "Inactive Parent cannot be renamed", category: "conflict", httpStatus: 409 });
    const displayName = parentDisplayName(input.displayName);
    if (!displayName) throw new DomainError({ code: ErrorCode.InvalidInput, message: "Parent name is required", category: "validation", httpStatus: 400 });
    if (displayName === current.displayName) return current;
    if (!row.person_id || row.person_version === null) throw new DomainError({ code: ErrorCode.Conflict, message: "Parent does not have an explicit Person link", category: "conflict", httpStatus: 409 });
    const localDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit" }).format(this.clock());
    const personEvent = identityAudit(context, "identity.person_demographics_updated", "person", parseCanonicalId<"person">(row.person_id), { sourceType: "PARENT", sourceId: id, changedFields: ["fullName"], centerId: input.centerId }, at);
    const parentEvent = identityAudit(context, "identity.parent_user_updated", "parent_user", id, { changedFields: ["displayName"], centerId: input.centerId }, at);
    const sql = [
      "UPDATE persons SET full_name=?,updated_at=?,version=version+1",
      "WHERE id=? AND version=? AND EXISTS (SELECT 1 FROM parent_user_identity_view parent",
      "WHERE parent.id=? AND parent.version=? AND parent.status='ACTIVE' AND (",
      "EXISTS (SELECT 1 FROM parent_center_affiliations pa JOIN centers c ON c.id=pa.center_id AND c.status='active'",
      "WHERE pa.parent_user_id=parent.id AND pa.status='ACTIVE' AND pa.center_id=?)",
      "OR EXISTS (SELECT 1 FROM guardian_relationships gr JOIN student_profile_identity_view sp ON sp.id=gr.student_id AND sp.status='ACTIVE'",
      "WHERE gr.parent_user_id=parent.id AND gr.status='ACTIVE' AND gr.effective_from<=?",
      "AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?)",
      "AND (EXISTS (SELECT 1 FROM student_center_affiliations sa WHERE sa.student_profile_id=gr.student_id AND sa.center_id=?)",
      "OR EXISTS (SELECT 1 FROM subscriptions sb JOIN enrollments en ON en.subscription_id=sb.id JOIN running_classes rc ON rc.id=en.running_class_id",
      "WHERE sb.student_profile_id=gr.student_id AND sb.lifecycle='ACTIVE' AND en.effective_from_local_date<=?",
      "AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>?) AND rc.center_id=?)))))",
    ].join(" ");
    let result: D1Result[];
    try {
      result = await new D1AtomicWriter(this.db).commit([
        this.db.prepare(sql).bind(displayName, at, row.person_id, row.person_version, id, input.expectedVersion, input.centerId, at, at, input.centerId, localDate, localDate, input.centerId),
        conditionalIdentityAudit(this.db, personEvent, "changes()=1", []),
        this.db.prepare("UPDATE parent_users SET updated_at=?,version=version+1 WHERE id=? AND version=? AND status='ACTIVE' AND EXISTS(SELECT 1 FROM person_parent_user_links l JOIN persons p ON p.id=l.person_id WHERE l.parent_user_id=parent_users.id AND l.person_id=? AND p.version=?)").bind(at, id, input.expectedVersion, row.person_id, row.person_version + 1),
        conditionalIdentityAudit(this.db, parentEvent, "changes()=1", []),
      ]);
    } catch (error) { mapIdentityError(error); }
    if (result[0]?.meta?.changes !== 1 || result[2]?.meta?.changes !== 1) identityStale("Parent User");
    const updated = await this.get(id);
    if (!updated || updated.version !== input.expectedVersion + 1) identityStale("Parent User");
    return updated;
  }
  async mobileForParent(parentUserId:ParentUserId):Promise<string|null>{
    const row=await this.db.prepare("SELECT p.mobile FROM person_parent_user_links l JOIN persons p ON p.id=l.person_id WHERE l.parent_user_id=?").bind(parentUserId).first<{mobile:string|null}>();
    return row?.mobile??null;
  }
  async updateMobileInCenter(context:RequestContext,id:ParentUserId,input:{mobile:string|null;expectedVersion:number;centerId:CanonicalId<"center">}):Promise<ParentUser&{mobile:string|null}>{
    const at=this.clock().toISOString();
    const scoped=await new ParentDetailReadService(this.db).detail({parentId:id,centerIds:[input.centerId],auditAuthorized:false,now:at});
    if(!scoped)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Parent is not visible in authorized Center",category:"forbidden",httpStatus:403});
    const current=await this.get(id);
    if(!current)identityNotFound("Parent User");
    if(current.version!==input.expectedVersion)identityStale("Parent User");
    if(current.status!=="ACTIVE")throw new DomainError({code:ErrorCode.Conflict,message:"Inactive Parent mobile cannot be edited",category:"conflict",httpStatus:409});
    const person=await this.db.prepare("SELECT p.id,p.mobile,p.version FROM person_parent_user_links l JOIN persons p ON p.id=l.person_id WHERE l.parent_user_id=?").bind(id).first<{id:string;mobile:string|null;version:number}>();
    if(!person)throw new DomainError({code:ErrorCode.Conflict,message:"Parent does not have an explicit Person link",category:"conflict",httpStatus:409});
    const mobile=normalizePersonMobile(input.mobile);
    if(mobile===person.mobile)return{...current,mobile};
    const localDate=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Ho_Chi_Minh",year:"numeric",month:"2-digit",day:"2-digit"}).format(this.clock());
    const centerScope=(parentRef:string)=>[
      "(EXISTS (SELECT 1 FROM parent_center_affiliations pa JOIN centers c ON c.id=pa.center_id AND c.status='active'",
      "WHERE pa.parent_user_id="+parentRef+".id AND pa.status='ACTIVE' AND pa.center_id=?)",
      "OR EXISTS (SELECT 1 FROM guardian_relationships gr JOIN student_profiles sp ON sp.id=gr.student_id AND sp.status='ACTIVE'",
      "WHERE gr.parent_user_id="+parentRef+".id AND gr.status='ACTIVE' AND gr.effective_from<=?",
      "AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?)",
      "AND (EXISTS (SELECT 1 FROM student_center_affiliations sa WHERE sa.student_profile_id=gr.student_id AND sa.center_id=?)",
      "OR EXISTS (SELECT 1 FROM subscriptions sb JOIN enrollments en ON en.subscription_id=sb.id",
      "JOIN running_classes rc ON rc.id=en.running_class_id WHERE sb.student_profile_id=gr.student_id AND sb.lifecycle='ACTIVE'",
      "AND en.effective_from_local_date<=? AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>?)",
      "AND rc.center_id=?))))",
    ].join(" ");
    const centerArgs=[input.centerId,at,at,input.centerId,localDate,localDate,input.centerId];
    const personEvent=identityAudit(context,"identity.person_mobile_updated","person",parseCanonicalId<"person">(person.id),{sourceType:"PARENT",sourceId:id,changedFields:["mobile"],centerId:input.centerId},at);
    const parentEvent=identityAudit(context,"identity.parent_mobile_updated","parent_user",id,{changedFields:["mobile"],centerId:input.centerId},at);
    let result:D1Result[];
    try{
      result=await new D1AtomicWriter(this.db).commit([
        this.db.prepare("UPDATE persons SET mobile=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM person_parent_user_links l JOIN parent_user_identity_view parent ON parent.id=l.parent_user_id WHERE l.parent_user_id=? AND l.person_id=? AND parent.version=? AND parent.status='ACTIVE' AND "+centerScope("parent")+")").bind(mobile,at,person.id,person.version,id,person.id,input.expectedVersion,...centerArgs),
        conditionalIdentityAudit(this.db,personEvent,"changes()=1",[]),
        this.db.prepare("UPDATE parent_users SET updated_at=?,version=version+1 WHERE id=? AND version=? AND status='ACTIVE' AND "+centerScope("parent_users")+" AND EXISTS(SELECT 1 FROM person_parent_user_links l WHERE l.parent_user_id=parent_users.id AND l.person_id=?) AND EXISTS(SELECT 1 FROM persons p WHERE p.id=? AND p.mobile IS ? AND p.version=?)").bind(at,id,input.expectedVersion,...centerArgs,person.id,person.id,mobile,person.version+1),
        conditionalIdentityAudit(this.db,parentEvent,"changes()=1",[]),
      ]);
    }catch(error){mapIdentityError(error);}
    if(result[0]?.meta?.changes!==1||result[2]?.meta?.changes!==1)identityStale("Parent User");
    const updated=await this.get(id);
    if(!updated||updated.version!==input.expectedVersion+1)identityStale("Parent User");
    return{...updated,mobile};
  }
  async addContact(context:RequestContext,parentUserId:ParentUserId,input:ParentContactInput):Promise<ParentContactIdentifier>{if(!await this.get(parentUserId))identityNotFound("Parent User");const at=this.clock().toISOString(),prepared=this.contactInsertStatements(context,parentUserId,input,at);try{await new D1AtomicWriter(this.db).commit(prepared.statements);}catch(error){mapIdentityError(error);}return(await this.getContact(prepared.id))!;}
  async verifyContact(context:RequestContext,id:ParentContactIdentifierId):Promise<ParentContactIdentifier>{const current=await this.getContact(id);if(!current||current.retiredAt)identityNotFound("Parent Contact Identifier");if(current.verifiedAt)return current;const at=this.clock().toISOString();await new D1AtomicWriter(this.db).commit([this.db.prepare(`UPDATE parent_contact_identifiers SET verified_at=? WHERE id=? AND verified_at IS NULL AND retired_at IS NULL`).bind(at,id),new AuditRepository(this.db).prepareAppend(identityAudit(context,"identity.parent_contact_identifier_verified","parent_contact_identifier",id,{parentUserId:current.parentUserId},at))]);return(await this.getContact(id))!;}
  async retireContact(context:RequestContext,id:ParentContactIdentifierId):Promise<ParentContactIdentifier>{const current=await this.getContact(id);if(!current)identityNotFound("Parent Contact Identifier");if(current.retiredAt)return current;const at=this.clock().toISOString();await new D1AtomicWriter(this.db).commit([this.db.prepare(`UPDATE parent_contact_identifiers SET retired_at=?,is_primary=0 WHERE id=? AND retired_at IS NULL`).bind(at,id),new AuditRepository(this.db).prepareAppend(identityAudit(context,"identity.parent_contact_identifier_retired","parent_contact_identifier",id,{parentUserId:current.parentUserId},at))]);return(await this.getContact(id))!;}
  async findByContact(identifierType:ParentContactIdentifierType,value:string):Promise<ParentUser|null>{const normalized=normalizeParentContact(identifierType,value),row=await this.db.prepare(`SELECT p.* FROM parent_user_identity_view p JOIN parent_contact_identifiers i ON i.parent_user_id=p.id WHERE i.identifier_type=? AND i.normalized_value=? AND i.retired_at IS NULL`).bind(identifierType,normalized).first<ParentRow>();return row?mapParent(row):null;}
  async searchActive(query:string,limit=20):Promise<ParentSearchResult[]>{const term=query.trim().toLowerCase().slice(0,100),phoneAlias=/^0\d+$/.test(term)?`+84${term.slice(1)}`:term,like=`%${term}%`,phoneLike=`%${phoneAlias}%`;const rows=await this.db.prepare(`SELECT DISTINCT p.* FROM parent_user_identity_view p LEFT JOIN parent_contact_identifiers i ON i.parent_user_id=p.id AND i.retired_at IS NULL WHERE p.status='ACTIVE' AND (?='' OR lower(coalesce(p.display_name,'')) LIKE ? OR lower(coalesce(i.normalized_value,'')) LIKE ? OR lower(coalesce(i.normalized_value,'')) LIKE ?) ORDER BY lower(coalesce(p.display_name,'')),p.id LIMIT ?`).bind(term,like,like,phoneLike,Math.max(1,Math.min(25,limit))).all<ParentRow>();return Promise.all(rows.results.map(async row=>({parent:mapParent(row),contacts:(await this.listContacts(parseCanonicalId<"parent_user">(row.id))).filter(contact=>contact.retiredAt===null)})));}
  /** PAP-1844: Center-authorized Student Intake picker; never return out-of-Center Parent identities. */
  async searchActiveInCenter(query:string,centerId:CanonicalId<"center">,now:string,limit=20):Promise<ParentSearchResult[]> {
    const term=query.trim().toLowerCase().slice(0,100);
    const phoneAlias=/^0\d+$/.test(term)?`+84${term.slice(1)}`:term;
    const like=`%${term}%`,phoneLike=`%${phoneAlias}%`;
    const date=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Ho_Chi_Minh",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(now));
    const rows=await this.db.prepare(`
      SELECT DISTINCT p.* FROM parent_user_identity_view p
      LEFT JOIN parent_contact_identifiers i ON i.parent_user_id=p.id AND i.retired_at IS NULL
      LEFT JOIN parent_contact_channels ch ON ch.parent_user_id=p.id AND ch.retired_at IS NULL
      WHERE p.status='ACTIVE'
        AND (?='' OR lower(coalesce(p.display_name,'')) LIKE ? OR lower(coalesce(i.normalized_value,'')) LIKE ? OR lower(coalesce(i.normalized_value,'')) LIKE ? OR lower(coalesce(ch.contact_value,'')) LIKE ? OR lower(coalesce(ch.contact_value,'')) LIKE ?)
        AND (EXISTS (SELECT 1 FROM parent_center_affiliations pa JOIN centers c ON c.id=pa.center_id AND c.status='active'
          WHERE pa.parent_user_id=p.id AND pa.status='ACTIVE' AND pa.center_id=?)
          OR EXISTS (SELECT 1 FROM guardian_relationships gr JOIN student_profiles sp ON sp.id=gr.student_id AND sp.status='ACTIVE'
            WHERE gr.parent_user_id=p.id AND gr.status='ACTIVE' AND gr.effective_from<=?
              AND (gr.effective_until_exclusive IS NULL OR gr.effective_until_exclusive>?)
              AND (EXISTS (SELECT 1 FROM student_center_affiliations sa WHERE sa.student_profile_id=sp.id AND sa.center_id=?)
                OR EXISTS (SELECT 1 FROM subscriptions su JOIN enrollments en ON en.subscription_id=su.id
                  JOIN running_classes rc ON rc.id=en.running_class_id
                  WHERE su.student_profile_id=sp.id AND su.lifecycle='ACTIVE' AND en.effective_from_local_date<=?
                    AND (en.effective_until_exclusive_local_date IS NULL OR en.effective_until_exclusive_local_date>?) AND rc.center_id=?))))
      ORDER BY lower(coalesce(p.display_name,'')),p.id LIMIT ?
    `).bind(term,like,like,phoneLike,like,phoneLike,centerId,now,now,centerId,date,date,centerId,Math.max(1,Math.min(25,limit))).all<ParentRow>();
    return Promise.all(rows.results.map(async row=>({parent:mapParent(row),contacts:(await this.listContacts(parseCanonicalId<"parent_user">(row.id))).filter(contact=>contact.retiredAt===null),contactChannels:(await this.db.prepare("SELECT id,channel_type AS type,contact_value AS value FROM parent_contact_channels WHERE parent_user_id=? AND retired_at IS NULL ORDER BY channel_type,id").bind(row.id).all<{id:string;type:"FACEBOOK"|"ZALO";value:string}>()).results})));
  }
  async listContacts(parentUserId:ParentUserId):Promise<ParentContactIdentifier[]>{const rows=await this.db.prepare(`SELECT * FROM parent_contact_identifiers WHERE parent_user_id=? ORDER BY created_at,id`).bind(parentUserId).all<ContactRow>();return rows.results.map(mapContact);}
  private contactInsertStatements(context:RequestContext,parentUserId:ParentUserId,input:ParentContactInput,at:string):{id:ParentContactIdentifierId;statements:D1PreparedStatement[]}{const id=createCanonicalId<"parent_contact_identifier">(),normalized=normalizeParentContact(input.identifierType,input.value),verifiedAt=input.verified?at:null,statement=this.db.prepare(`INSERT INTO parent_contact_identifiers(id,parent_user_id,identifier_type,normalized_value,is_primary,verified_at,created_at,retired_at) VALUES(?,?,?,?,?,?,?,NULL)`).bind(id,parentUserId,input.identifierType,normalized,input.isPrimary?1:0,verifiedAt,at),audit=new AuditRepository(this.db).prepareAppend(identityAudit(context,"identity.parent_contact_identifier_added","parent_contact_identifier",id,{parentUserId,identifierType:input.identifierType,isPrimary:Boolean(input.isPrimary)},at));return{id,statements:[statement,audit]};}
  private async getContact(id:ParentContactIdentifierId):Promise<ParentContactIdentifier|null>{const row=await this.db.prepare(`SELECT * FROM parent_contact_identifiers WHERE id=?`).bind(id).first<ContactRow>();return row?mapContact(row):null;}
}
function mapParent(row:ParentRow):ParentUser{return{id:parseCanonicalId<"parent_user">(row.id),displayName:row.display_name,status:row.status,createdAt:row.created_at,updatedAt:row.updated_at,version:row.version};}
function mapContact(row:ContactRow):ParentContactIdentifier{return{id:parseCanonicalId<"parent_contact_identifier">(row.id),parentUserId:parseCanonicalId<"parent_user">(row.parent_user_id),identifierType:row.identifier_type,normalizedValue:row.normalized_value,isPrimary:Boolean(row.is_primary),verifiedAt:row.verified_at,createdAt:row.created_at,retiredAt:row.retired_at};}
