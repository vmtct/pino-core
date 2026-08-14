import type { RequestContext } from "../../../app/request-context";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { resolvePublicMediaUrl } from "../../media/application/media-storage";

export type PublicationStatus = "draft" | "published" | "archived";
export interface SyllabusInput {
  pathProgramId: CanonicalId<"path_program">;
  curriculumWeek: number;
  title: string;
  shortDescription?: string | null;
  publicDescription?: string | null;
  skillSummary?: string | null;
  keywords?: string | null;
  ageMin?: number | null;
  ageMax?: number | null;
  thumbnailMediaAssetId?: CanonicalId<"media_asset"> | null;
  coverMediaAssetId?: CanonicalId<"media_asset"> | null;
  publicationStatus?: PublicationStatus;
}
export interface SyllabusRecord extends Required<Omit<SyllabusInput,"publicationStatus">> {
  id: CanonicalId<"syllabus">;
  publicationStatus: PublicationStatus;
  thumbnailUrl: string | null;
  coverUrl: string | null;
}
interface SyllabusRow {id:string;path_program_id:string;curriculum_week:number;title:string;short_description:string|null;public_description:string|null;skill_summary:string|null;keywords:string|null;age_min:number|null;age_max:number|null;thumbnail_media_asset_id:string|null;cover_media_asset_id:string|null;thumbnail_object_key:string|null;cover_object_key:string|null;publication_status:PublicationStatus}
const SELECT_SYLLABUS=`SELECT sy.id,sy.path_program_id,sy.curriculum_week,sy.title,sy.short_description,sy.public_description,sy.skill_summary,sy.keywords,sy.age_min,sy.age_max,sy.thumbnail_media_asset_id,sy.cover_media_asset_id,sy.publication_status,thumb.object_key thumbnail_object_key,cover.object_key cover_object_key FROM syllabi sy LEFT JOIN media_assets thumb ON thumb.id=sy.thumbnail_media_asset_id AND thumb.status='ready' LEFT JOIN media_assets cover ON cover.id=sy.cover_media_asset_id AND cover.status='ready'`;

export class SyllabusService {
  constructor(private readonly db:D1Database) {}

  async create(context:RequestContext,input:SyllabusInput,now=new Date()):Promise<CanonicalId<"syllabus">>{
    validate(input);const id=createCanonicalId<"syllabus">();const at=now.toISOString();
    await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`INSERT INTO syllabi(id,path_program_id,curriculum_week,title,short_description,public_description,skill_summary,keywords,age_min,age_max,thumbnail_media_asset_id,cover_media_asset_id,publication_status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,input.pathProgramId,input.curriculumWeek,input.title.trim(),input.shortDescription??null,input.publicDescription??null,input.skillSummary??null,input.keywords??null,input.ageMin??null,input.ageMax??null,input.thumbnailMediaAssetId??null,input.coverMediaAssetId??null,input.publicationStatus??"draft",at,at),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"catalog.syllabus_created","syllabus",id,{pathProgramId:input.pathProgramId,curriculumWeek:input.curriculumWeek},undefined,at)),
    ]);return id;
  }

  async update(context:RequestContext,id:CanonicalId<"syllabus">,input:SyllabusInput,now=new Date()):Promise<void>{
    validate(input);const existing=await this.get(id);if(!existing)throw notFound();if(existing.pathProgramId!==input.pathProgramId)throw new DomainError({code:ErrorCode.SessionPathMismatch,message:"Syllabus Path is immutable",category:"validation",httpStatus:400});const next=input.publicationStatus??existing.publicationStatus;
    if(existing.publicationStatus==="archived"&&next!=="archived")throw lifecycle();
    const at=now.toISOString();await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE syllabi SET path_program_id=?,curriculum_week=?,title=?,short_description=?,public_description=?,skill_summary=?,keywords=?,age_min=?,age_max=?,thumbnail_media_asset_id=?,cover_media_asset_id=?,publication_status=?,version=version+1,updated_at=? WHERE id=?`).bind(input.pathProgramId,input.curriculumWeek,input.title.trim(),input.shortDescription??null,input.publicDescription??null,input.skillSummary??null,input.keywords??null,input.ageMin??null,input.ageMax??null,input.thumbnailMediaAssetId??null,input.coverMediaAssetId??null,next,at,id),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"catalog.syllabus_updated","syllabus",id,{publicationStatus:next},undefined,at)),
    ]);
  }

  async get(id:CanonicalId<"syllabus">):Promise<SyllabusRecord|null>{const row=await this.db.prepare(`${SELECT_SYLLABUS} WHERE sy.id=?`).bind(id).first<SyllabusRow>();return row?map(row):null;}
  async list(pathProgramId?:CanonicalId<"path_program">):Promise<SyllabusRecord[]>{const statement=pathProgramId?this.db.prepare(`${SELECT_SYLLABUS} WHERE sy.path_program_id=? ORDER BY sy.curriculum_week,sy.id`).bind(pathProgramId):this.db.prepare(`${SELECT_SYLLABUS} ORDER BY sy.path_program_id,sy.curriculum_week,sy.id`);return (await statement.all<SyllabusRow>()).results.map(map);}
}

function validate(input:SyllabusInput):void{if(!Number.isInteger(input.curriculumWeek)||input.curriculumWeek<=0||!input.title.trim()||(input.ageMin!==undefined&&input.ageMin!==null&&(!Number.isInteger(input.ageMin)||input.ageMin<0))||(input.ageMax!==undefined&&input.ageMax!==null&&(!Number.isInteger(input.ageMax)||input.ageMax<0))||(input.ageMin!=null&&input.ageMax!=null&&input.ageMax<input.ageMin))throw new DomainError({code:ErrorCode.InvalidInput,message:"The Syllabus data is invalid",category:"validation",httpStatus:400});}
function map(row:SyllabusRow):SyllabusRecord{return{id:parseCanonicalId<"syllabus">(row.id),pathProgramId:parseCanonicalId<"path_program">(row.path_program_id),curriculumWeek:row.curriculum_week,title:row.title,shortDescription:row.short_description,publicDescription:row.public_description,skillSummary:row.skill_summary,keywords:row.keywords,ageMin:row.age_min,ageMax:row.age_max,thumbnailMediaAssetId:row.thumbnail_media_asset_id?parseCanonicalId<"media_asset">(row.thumbnail_media_asset_id):null,coverMediaAssetId:row.cover_media_asset_id?parseCanonicalId<"media_asset">(row.cover_media_asset_id):null,thumbnailUrl:row.thumbnail_object_key?resolvePublicMediaUrl(row.thumbnail_object_key):null,coverUrl:row.cover_object_key?resolvePublicMediaUrl(row.cover_object_key):null,publicationStatus:row.publication_status};}
function notFound():DomainError{return new DomainError({code:ErrorCode.NotFound,message:"Syllabus not found",category:"not_found",httpStatus:404});}
function lifecycle():DomainError{return new DomainError({code:ErrorCode.SyllabusInvalidLifecycle,message:"Archived Syllabus cannot be republished",category:"conflict",httpStatus:409});}
