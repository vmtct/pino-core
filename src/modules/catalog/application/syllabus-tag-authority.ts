import {activeGlobalFounder} from "../../access-control/application/global-founder-record-guard";
import type {AccessResourceContext} from "../../access-control/domain/types";
import {TagAssociationError,type TagRecordAdapter,type TagRecordRef} from "../../global-tags/application/tag-association-kernel";
import {parseCanonicalId} from "../../../platform/ids/canonical-id";

type SyllabusTagKind = "learning_syllabus" | "learning_syllabus_version";
const eligibleOwner = `((s.owner_type='HOUSE_PATH' AND EXISTS
  (SELECT 1 FROM path_programs p WHERE p.id=s.owner_id))
  OR (s.owner_type='HOUSE_CURRICULUM' AND EXISTS
  (SELECT 1 FROM learning_curriculum_owners o WHERE o.id=s.owner_id)))`;

// The choice is closed over registered server kinds. No table or owner scope is
// supplied by the caller. Historical owners remain readable; TOPPI is retired.
function source(kind: SyllabusTagKind) {
  return kind === "learning_syllabus"
    ? {from:"learning_syllabi s",id:"s.id",revision:"s.revision"}
    : {from:"learning_syllabus_versions v JOIN learning_syllabi s ON s.id=v.syllabus_id",id:"v.id",revision:"v.revision"};
}

/** Matches the native BO syllabus transport resource(owner), excluding retired
 * and missing owners. The private transport runs actual BO surface + record
 * action checks; the protected GLOBAL system Founder gets registered grants,
 * so the same activeGlobalFounder predicate rechecks that authority in D1. */
export async function syllabusTagResource(db:D1Database, record:TagRecordRef):Promise<AccessResourceContext> {
  if(record.kind!=="learning_syllabus"&&record.kind!=="learning_syllabus_version")
    throw new TagAssociationError("TAG_RECORD_KIND_UNADMITTED",400);
  const q=source(record.kind);
  const row=await db.prepare(`SELECT s.owner_type,s.owner_id FROM ${q.from}
    WHERE ${q.id}=? AND ${eligibleOwner}`).bind(record.id).first<{owner_type:string;owner_id:string}>();
  if(!row)throw new TagAssociationError("TAG_RECORD_DENIED",403);
  return row.owner_type==="HOUSE_PATH"?{pathId:parseCanonicalId<"path_program">(row.owner_id)}:{};
}

function authority(kind:SyllabusTagKind):Pick<TagRecordAdapter,"kind"|"authorizedRecord"|"commitFence"> {
  const q=source(kind);
  return {
    kind,
    authorizedRecord(db,context,record) {
      return db.prepare(`SELECT ${q.revision} AS version FROM ${q.from}
        WHERE ${q.id}=? AND ${eligibleOwner} AND ${activeGlobalFounder}`).bind(record.id,context.actorId);
    },
    commitFence(db,context,record) {
      return db.prepare(`SELECT CASE WHEN EXISTS(SELECT 1 FROM ${q.from}
        WHERE ${q.id}=? AND ${eligibleOwner} AND ${activeGlobalFounder})
        THEN 1 ELSE abs(-9223372036854775808) END AS syllabus_tag_commit_guard`).bind(record.id,context.actorId);
    },
  };
}
export const syllabusTagAuthority=authority("learning_syllabus");
export const syllabusVersionTagAuthority=authority("learning_syllabus_version");
