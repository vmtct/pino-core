import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { MediaAssetService } from "../../media/application/media-asset-service";
import type { LearningSyllabusVersionId } from "../domain/shared-learning-syllabus";
import type { LearningSyllabusProfilePublishAdapter } from "./learning-syllabus-service";
import { invalid, normalizeRichContent, normalizeToolTags, normalizeWorksheetIds, requireReadyWorksheets, stale, type SyllabusRichContent } from "./syllabus-profile-validation";

interface Row{syllabus_version_id:string;rich_content_json:string;tool_tags_json:string;revision:number;updated_at:string}
interface WorksheetRow{media_asset_id:string}
export interface ArtSyllabusProfile{syllabusVersionId:LearningSyllabusVersionId;richContent:SyllabusRichContent;toolTags:string[];worksheetMediaIds:CanonicalId<"media_asset">[];revision:number;updatedAt:string}
export interface ArtSyllabusProfileInput{richContent:unknown;toolTags:string[];worksheetMediaIds:CanonicalId<"media_asset">[];expectedRevision:number|null}

export class ArtSyllabusProfileService implements LearningSyllabusProfilePublishAdapter{
  constructor(private readonly db:D1Database,private readonly media:Pick<MediaAssetService,"get">,private readonly clock:()=>Date=()=>new Date()){}
  async get(versionId:LearningSyllabusVersionId):Promise<ArtSyllabusProfile|null>{
    const row=await this.db.prepare(`SELECT * FROM art_syllabus_profiles WHERE syllabus_version_id=?`).bind(versionId).first<Row>();if(!row)return null;
    const refs=(await this.db.prepare(`SELECT media_asset_id FROM art_syllabus_profile_worksheets WHERE syllabus_version_id=? ORDER BY position`).bind(versionId).all<WorksheetRow>()).results;
    return{syllabusVersionId:parseCanonicalId<"learning_syllabus_version">(row.syllabus_version_id),richContent:JSON.parse(row.rich_content_json) as SyllabusRichContent,toolTags:JSON.parse(row.tool_tags_json) as string[],worksheetMediaIds:refs.map(value=>parseCanonicalId<"media_asset">(value.media_asset_id)),revision:row.revision,updatedAt:row.updated_at};
  }
  async save(versionId:LearningSyllabusVersionId,input:ArtSyllabusProfileInput):Promise<ArtSyllabusProfile>{
    const rich=normalizeRichContent(input.richContent),tags=normalizeToolTags(input.toolTags),refs=normalizeWorksheetIds(input.worksheetMediaIds);await requireReadyWorksheets(this.media,refs,true);
    const token=createCanonicalId(),at=this.clock().toISOString(),statements:D1PreparedStatement[]=[];
    if(input.expectedRevision===null)statements.push(this.db.prepare(`INSERT INTO art_syllabus_profiles(syllabus_version_id,rich_content_json,tool_tags_json,revision,mutation_token,updated_at) VALUES(?,?,?,1,?,?)`).bind(versionId,JSON.stringify(rich),JSON.stringify(tags),token,at));
    else{statements.push(this.db.prepare(`DELETE FROM art_syllabus_profile_worksheets WHERE syllabus_version_id=? AND EXISTS(SELECT 1 FROM art_syllabus_profiles WHERE syllabus_version_id=? AND revision=?)`).bind(versionId,versionId,input.expectedRevision));statements.push(this.db.prepare(`UPDATE art_syllabus_profiles SET rich_content_json=?,tool_tags_json=?,revision=revision+1,mutation_token=?,updated_at=? WHERE syllabus_version_id=? AND revision=?`).bind(JSON.stringify(rich),JSON.stringify(tags),token,at,versionId,input.expectedRevision));}
    refs.forEach((id,index)=>statements.push(this.db.prepare(`INSERT INTO art_syllabus_profile_worksheets(syllabus_version_id,position,media_asset_id,mutation_token) VALUES(?,?,?,?)`).bind(versionId,index+1,id,token)));
    try{await this.db.batch(statements);}catch(cause){mapWrite(cause,"ArtChitect");}const saved=await this.get(versionId);if(!saved||saved.worksheetMediaIds.length!==refs.length||(input.expectedRevision!==null&&saved.revision!==input.expectedRevision+1))stale("ArtChitect");return saved;
  }
  async preparePublication({version}:{version:{id:LearningSyllabusVersionId}}){const profile=await this.get(version.id);if(!profile)throwInvalid("ArtChitect profile is missing");normalizeRichContent(profile.richContent);await requireReadyWorksheets(this.media,profile.worksheetMediaIds,true);return{statements:[],auditMetadata:{profileRevision:profile.revision,worksheetMediaIds:profile.worksheetMediaIds,toolTags:profile.toolTags}};}
}
function throwInvalid(message:string):never{return invalid(message);}
export function mapWrite(cause:unknown,label:string):never{const value=String(cause);if(value.includes("SYLLABUS_PROFILE_STALE_REVISION")||value.includes("UNIQUE constraint failed"))stale(label);throw cause;}
