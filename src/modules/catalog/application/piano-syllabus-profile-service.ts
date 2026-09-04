import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import type { PianoPracticeService } from "../../piano-practice/application/piano-practice-service";
import type { PracticePageId, PracticeResourceId, PracticeResourceVersionId } from "../../piano-practice/domain/piano-practice";
import type { LearningSyllabusProfilePublishAdapter } from "./learning-syllabus-service";
import type { LearningSyllabusVersionId } from "../domain/shared-learning-syllabus";
import { invalid, requirePublishedPracticePage, stale as staleProfile } from "./syllabus-profile-validation";

interface Row { syllabus_version_id:string;practice_resource_id:string;practice_resource_version_id:string;practice_page_id:string;revision:number;updated_at:string }
export interface PianoSyllabusProfile {
  syllabusVersionId:LearningSyllabusVersionId;
  practiceResourceId:PracticeResourceId;
  practiceResourceVersionId:PracticeResourceVersionId;
  practicePageId:PracticePageId;
  revision:number;
  updatedAt:string;
}
export interface PianoSyllabusProfileInput {
  practiceResourceId:PracticeResourceId;
  practiceResourceVersionId:PracticeResourceVersionId;
  practicePageId:PracticePageId;
  expectedRevision:number|null;
}

export class PianoSyllabusProfileService implements LearningSyllabusProfilePublishAdapter {
  constructor(private readonly db:D1Database,private readonly practice:Pick<PianoPracticeService,"version"|"getResource">,private readonly clock:()=>Date=()=>new Date()){}

  async get(versionId:LearningSyllabusVersionId):Promise<PianoSyllabusProfile|null>{
    const row=await this.db.prepare(`SELECT * FROM piano_syllabus_profiles WHERE syllabus_version_id=?`).bind(versionId).first<Row>();
    return row?map(row):null;
  }

  async save(versionId:LearningSyllabusVersionId,input:PianoSyllabusProfileInput):Promise<PianoSyllabusProfile>{
    await requirePublishedPracticePage(this.practice,input);
    const at=this.clock().toISOString();
    if(input.expectedRevision===null){
      try{await this.db.prepare(`INSERT INTO piano_syllabus_profiles(syllabus_version_id,practice_resource_id,practice_resource_version_id,practice_page_id,revision,updated_at) VALUES(?,?,?,?,1,?)`).bind(versionId,input.practiceResourceId,input.practiceResourceVersionId,input.practicePageId,at).run();}catch(cause){mapWrite(cause);}
    }else{
      const result=await this.db.prepare(`UPDATE piano_syllabus_profiles SET practice_resource_id=?,practice_resource_version_id=?,practice_page_id=?,revision=revision+1,updated_at=? WHERE syllabus_version_id=? AND revision=?`).bind(input.practiceResourceId,input.practiceResourceVersionId,input.practicePageId,at,versionId,input.expectedRevision).run();
      if(Number(result.meta.changes??0)!==1)stale();
    }
    return (await this.get(versionId))!;
  }

  async preparePublication({version}:{version:{id:LearningSyllabusVersionId}}){
    const profile=await this.get(version.id);if(!profile)invalid("PianoHouse profile is missing");
    await requirePublishedPracticePage(this.practice,profile);
    return{statements:[],auditMetadata:{practiceResourceId:profile.practiceResourceId,practiceResourceVersionId:profile.practiceResourceVersionId,practicePageId:profile.practicePageId,profileRevision:profile.revision}};
  }

}

function map(row:Row):PianoSyllabusProfile{return{syllabusVersionId:parseCanonicalId<"learning_syllabus_version">(row.syllabus_version_id),practiceResourceId:parseCanonicalId<"practice_resource">(row.practice_resource_id),practiceResourceVersionId:parseCanonicalId<"practice_resource_version">(row.practice_resource_version_id),practicePageId:parseCanonicalId<"practice_page">(row.practice_page_id),revision:row.revision,updatedAt:row.updated_at};}
function stale():never{return staleProfile("PianoHouse");}
function mapWrite(cause:unknown):never{const value=String(cause);if(value.includes("SYLLABUS_PROFILE_KIND_MISMATCH"))invalid("PianoHouse profile does not match the attached Syllabus version");if(value.includes("UNIQUE constraint failed"))stale();throw cause;}
