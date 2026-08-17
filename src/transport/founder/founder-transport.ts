import type { FounderActorContext } from "../../app/request-context";
import { createFounderRequestContext } from "../../app/request-context";
import { RunningClassService } from "../../modules/delivery/application/running-class-service";
import { SyllabusService } from "../../modules/catalog/application/syllabus-service";
import { SessionService } from "../../modules/delivery/application/session-service";
import { RegistrationLifecycleService } from "../../modules/delivery/application/lifecycle-service";
import { AttendanceService } from "../../modules/delivery/application/attendance-service";
import { ContentService } from "../../modules/content/application/content-service";
import { createAuditEvent } from "../../platform/audit/audit-factory";
import { AuditRepository } from "../../platform/audit/audit-repository";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId } from "../../platform/ids/canonical-id";
import { MediaAssetRepository } from "../../modules/media/infrastructure/d1/media-asset-repository";
import { R2MediaStorage } from "../../modules/media/infrastructure/r2/r2-media-storage";
import { resolvePublicMediaUrl } from "../../modules/media/application/media-storage";
import { D1AtomicWriter } from "../../platform/persistence/atomic-writer";
import { allocatedSeatsSql, EFFECTIVE_CAPACITY_SQL, mapAvailability } from "../../modules/delivery/infrastructure/d1/session-availability";

export interface FounderRequest { method: string; path: string; body?: unknown; idempotencyKey?: string }
export interface FounderResponse { status: number; body: unknown; requestId: string }
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export async function executeFounderRequest(env: Env, request: FounderRequest, actor: FounderActorContext): Promise<FounderResponse> {
  const context = createFounderRequestContext(env.APP_ENV, validateActor(actor));
  try {
    const body = await dispatch(env, context, request);
    return { status: request.method === "POST" ? 201 : 200, body, requestId: context.requestId };
  } catch (error) {
    const failure = error instanceof DomainError ? error : new DomainError({ code: ErrorCode.Internal, message: "An unexpected error occurred", category: "internal", httpStatus: 500, cause: error });
    return { status: failure.httpStatus, body: { error: { code: failure.code, message: failure.message, requestId: context.requestId } }, requestId: context.requestId };
  }
}

async function dispatch(env: Env, context: ReturnType<typeof createFounderRequestContext>, request: FounderRequest): Promise<unknown> {
  const method = request.method.toUpperCase();
  const parts = request.path.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  const [resource, id, action] = parts;
  const input = objectBody(request.body);
  if (resource === "path-programs") {
    if (method === "GET" && !id) return { data: await listPathPrograms(env.DB) };
    if (method === "GET" && id) return required(await getPathProgram(env.DB,id), "Path Program");
  }
  if (resource === "running-classes") {
    const service = new RunningClassService(env.DB);
    if (method === "GET" && !id) return { data: await service.list(optionalId(input.pathProgramId)) };
    if (method === "GET" && id) return required(await service.get(parseCanonicalId<"running_class">(id)), "Running Class");
    if (method === "POST" && !id) return { id: await service.create(context, input as never) };
    if (method === "PUT" && id) { await service.update(context, parseCanonicalId<"running_class">(id), input as never); return { id }; }
  }
  if (resource === "syllabi") {
    const service = new SyllabusService(env.DB);
    if (method === "GET" && !id) return { data: await service.list(optionalId(input.pathProgramId)) };
    if (method === "GET" && id) return required(await service.get(parseCanonicalId<"syllabus">(id)), "Syllabus");
    if (method === "POST" && !id) return { id: await service.create(context, input as never) };
    if (method === "PUT" && id) { await service.update(context, parseCanonicalId<"syllabus">(id), input as never); return { id }; }
  }
  if (resource === "sessions") {
    if (method === "GET" && !id) return { data: await listSessions(env.DB,new Date().toISOString()) };
    if (method === "GET" && id && action === "registrations") return { data: await listRegistrations(env.DB, id) };
    if (method === "GET" && id) return required(await getSession(env.DB,id,new Date().toISOString()), "Session");
    if (method === "POST" && !id) return { id: await new SessionService(env.DB).materializeOccurrence(context, input as never) };
    if (method === "PATCH" && id) { await new SessionService(env.DB).updateCapacity(context, parseCanonicalId<"session">(id), numberField(input.capacity)); return { id }; }
  }
  if (resource === "registrations" && id) {
    if (method === "GET" && !action) return required(await getRegistration(env.DB, id), "Registration");
    if (method === "POST" && (action === "confirm" || action === "cancel")) {
      await new RegistrationLifecycleService(env.DB).execute(context, parseCanonicalId<"public_registration">(id), action, requiredKey(request.idempotencyKey)); return { id, status: action === "confirm" ? "confirmed" : "cancelled" };
    }
    if (method === "POST" && action === "attendance") return new AttendanceService(env.DB).record(context, input as never, requiredKey(request.idempotencyKey));
  }
  if (resource === "content" && id === "piner") {
    const service = new ContentService(env.DB);
    if (method === "GET" && !action) return service.getFounderRegistry(input.locale);
    if (method === "PUT" && !action) return service.saveDraft(context, input);
    if (method === "POST" && action === "publish") return service.publish(context, input.locale);
    if (method === "POST" && action === "rollback") return service.rollback(context, input);
  }
  if (resource === "media" && method === "POST" && !id) return uploadMedia(env, context, input);
  throw new DomainError({ code: ErrorCode.NotFound, message: "Founder operation not found", category: "not_found", httpStatus: 404 });
}

interface FounderSessionRow {id:string;running_class_id:string|null;path_program_id:string|null;syllabus_id:string|null;local_date:string|null;starts_at:string;ends_at:string;booking_opens_at:string;booking_closes_at:string;capacity:number;allocated:number;status:string;access_offers_json:string}
interface FounderRegistrationRow {id:string;session_id:string;registration_status:string;contact_name:string;contact_phone:string;contact_email:string|null;child_name:string;child_date_of_birth:string|null;canonical_student_id:string|null;submitted_at:string}
async function listPathPrograms(db:D1Database){return(await db.prepare(`SELECT id,code,display_name displayName,status FROM path_programs ORDER BY display_name,id`).all()).results;}
async function getPathProgram(db:D1Database,id:string){return db.prepare(`SELECT id,code,display_name displayName,status FROM path_programs WHERE id=?`).bind(id).first();}
const FOUNDER_SESSION_SELECT=`SELECT s.id,s.running_class_id,s.path_program_id,s.syllabus_id,s.local_date,s.starts_at,s.ends_at,s.booking_opens_at,s.booking_closes_at,${EFFECTIVE_CAPACITY_SQL} capacity,${allocatedSeatsSql("?")} allocated,s.status,COALESCE((SELECT json_group_array(json_object('offerType',offer_type)) FROM (SELECT offer_type FROM session_access_offers WHERE session_id=s.id ORDER BY offer_type)),'[]') access_offers_json FROM sessions s LEFT JOIN running_classes rc ON rc.id=s.running_class_id`;
async function listSessions(db:D1Database,now:string){const rows=await db.prepare(`${FOUNDER_SESSION_SELECT} WHERE unixepoch(s.ends_at)>=unixepoch(?) ORDER BY s.starts_at,s.id`).bind(now,now).all<FounderSessionRow>();return rows.results.map(mapFounderSession);}
async function getSession(db:D1Database,id:string,now:string){const row=await db.prepare(`${FOUNDER_SESSION_SELECT} WHERE s.id=?`).bind(now,id).first<FounderSessionRow>();return row?mapFounderSession(row):null;}
function mapFounderSession(row:FounderSessionRow){return{id:row.id,runningClassId:row.running_class_id,pathProgramId:row.path_program_id,syllabusId:row.syllabus_id,localDate:row.local_date,startsAt:row.starts_at,endsAt:row.ends_at,bookingOpensAt:row.booking_opens_at,bookingClosesAt:row.booking_closes_at,availability:mapAvailability(row.capacity,row.allocated),accessOffers:JSON.parse(row.access_offers_json) as Array<{offerType:string}>,status:row.status};}
async function listRegistrations(db:D1Database,id:string){const rows=await db.prepare(`SELECT id,session_id,registration_status,contact_name,contact_phone,contact_email,child_name,child_date_of_birth,canonical_student_id,submitted_at FROM lead_public_registrations WHERE session_id=? ORDER BY submitted_at,id`).bind(id).all<FounderRegistrationRow>();return rows.results.map(mapFounderRegistration);}
async function getRegistration(db:D1Database,id:string){const row=await db.prepare(`SELECT id,session_id,registration_status,contact_name,contact_phone,contact_email,child_name,child_date_of_birth,canonical_student_id,submitted_at FROM lead_public_registrations WHERE id=?`).bind(id).first<FounderRegistrationRow>();return row?mapFounderRegistration(row):null;}
function mapFounderRegistration(row:FounderRegistrationRow){return{id:row.id,sessionId:row.session_id,status:row.registration_status,contactName:row.contact_name,contactPhone:row.contact_phone,contactEmail:row.contact_email,childName:row.child_name,childDateOfBirth:row.child_date_of_birth,canonicalStudentId:row.canonical_student_id,createdAt:row.submitted_at};}

async function uploadMedia(env:Env, context:ReturnType<typeof createFounderRequestContext>, input:Record<string,unknown>) {
  if (!env.MEDIA) throw new DomainError({ code: ErrorCode.DatabaseUnavailable, message: "Media storage is unavailable", category: "infrastructure", httpStatus: 503 });
  const bytes = input.bytes instanceof ArrayBuffer ? new Uint8Array(input.bytes) : null;
  const syllabusId = parseCanonicalId<"syllabus">(stringField(input.syllabusId));
  const role = input.role; if (role !== "thumbnail" && role !== "cover" && role !== "gallery") invalid("Invalid media role");
  if (!bytes || bytes.byteLength === 0 || bytes.byteLength > MAX_IMAGE_BYTES) invalid("Image must be between 1 byte and 5 MiB");
  if (!(await env.DB.prepare(`SELECT 1 FROM syllabi WHERE id=?`).bind(syllabusId).first())) invalid("Syllabus not found");
  const mime = sniff(bytes); if (!mime || input.mimeType !== mime) invalid("Image content does not match an allowed MIME type");
  const extension = mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" : "webp";
  const id = createCanonicalId<"media_asset">(); const objectKey = `syllabus/${syllabusId}/${role}-${id}.${extension}`; const at = new Date().toISOString();
  const checksum = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(value => value.toString(16).padStart(2,"0")).join("");
  const storage = new R2MediaStorage(env.MEDIA);
  await storage.put({ objectKey, body: bytes, mimeType: mime, cacheControl: "public, max-age=31536000, immutable", customMetadata: { mediaAssetId: id, role } });
  try {
    await new D1AtomicWriter(env.DB).commit([
      new MediaAssetRepository(env.DB).prepareInsert({ id, provider:"r2", bucket:"pino-media", objectKey, mimeType:mime, byteSize:bytes.byteLength, width:null, height:null, altText:typeof input.altText === "string" ? input.altText.slice(0,1000) : null, checksumSha256:checksum, status:"ready", createdAt:at, updatedAt:at, archivedAt:null }),
      new AuditRepository(env.DB).prepareAppend(createAuditEvent(context,"media.asset_uploaded","media_asset",id,{ syllabusId, role, objectKey, mimeType:mime, byteSize:bytes.byteLength },undefined,at)),
    ]);
  } catch (error) { await storage.delete(objectKey); throw error; }
  return { id, publicUrl: resolvePublicMediaUrl(objectKey), mimeType:mime, byteSize:bytes.byteLength, objectKey };
}

function sniff(bytes:Uint8Array):"image/jpeg"|"image/png"|"image/webp"|null { if(bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return"image/jpeg";if(bytes.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v))return"image/png";if(bytes.length>=12&&String.fromCharCode(...bytes.slice(0,4))==="RIFF"&&String.fromCharCode(...bytes.slice(8,12))==="WEBP")return"image/webp";return null; }
function validateActor(actor:FounderActorContext):FounderActorContext { if(actor?.actorType!=="founder"||typeof actor.subject!=="string"||!actor.subject.trim())throw new DomainError({code:ErrorCode.Unauthorized,message:"Founder actor is required",category:"unauthorized",httpStatus:401});return actor; }
function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(typeof value!=="object"||value===null||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function stringField(value:unknown):string{if(typeof value!=="string"||!value)return invalid("Required string is missing");return value;}
function numberField(value:unknown):number{if(typeof value!=="number")return invalid("Required number is missing");return value;}
function optionalId(value:unknown):never { return (value === undefined ? undefined : parseCanonicalId(stringField(value))) as never; }
function required<T>(value:T|null,name:string):T{if(value===null)throw new DomainError({code:ErrorCode.NotFound,message:`${name} not found`,category:"not_found",httpStatus:404});return value;}
function requiredKey(value:string|undefined):string{if(!value||value.length>255)return invalid("A valid idempotency key is required");return value;}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
