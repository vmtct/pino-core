import type {RequestContext} from "./request-context";
import {pinoriaItemTagAuthority} from "../modules/pinoria/application/pinoria-item-tag-authority";
import {syllabusTagAuthority,syllabusVersionTagAuthority} from "../modules/catalog/application/syllabus-tag-authority";
import {specialtyV2TagAuthority} from "../modules/catalog/application/specialty-v2-tag-authority";
import {mytimeWorkshopTagAuthority} from "../modules/learning-mission/application/mytime-workshop-tag-authority";
import {
  TagAssociationError, type TagRecordAdapter, type TagRecordKind, type TagRecordRef,
} from "../modules/global-tags/application/tag-association-kernel";
import {missionTagAssociationAuthority} from "../modules/learning-mission/application/mission-tag-association-adapter";
import {isCanonicalId, parseCanonicalId} from "../platform/ids/canonical-id";
import type {TagCommandContext} from "../modules/global-tags/application/global-tag-registry";

type RecordAuthority = Pick<TagRecordAdapter, "kind" | "authorizedRecord" | "commitFence">;
const authorities = {
  learning_mission: missionTagAssociationAuthority,
  learning_specialty_v2: specialtyV2TagAuthority,
  mytime_workshop_event: mytimeWorkshopTagAuthority,
  learning_syllabus: syllabusTagAuthority,
  learning_syllabus_version: syllabusVersionTagAuthority,
  pinoria_item: pinoriaItemTagAuthority,
} as const satisfies Record<TagRecordKind, RecordAuthority>;

export interface ResolvedFounderTagRecord {
  readonly target: TagRecordRef;
  authorizedRecord(db: D1Database, mode: "view" | "manage"): D1PreparedStatement;
  commitFence(db: D1Database, replay: TagCommandContext["replay"]): D1PreparedStatement;
}

/** Use after the private Founder entrance and command permission check.
 * Record existence and live Founder scope are verified at admission and again at commit.
 */
export function resolveFounderTagRecord(
  context: RequestContext, kind: unknown, id: unknown,
): ResolvedFounderTagRecord {
  if ((context.environment !== "staging" && context.environment !== "development") ||
      context.actor?.actorType !== "founder" || !isCanonicalId(context.actor.subject)) {
    throw new TagAssociationError("TAG_RECORD_FOUNDER_REQUIRED", 403);
  }
  if (typeof kind !== "string" || !Object.hasOwn(authorities, kind)) {
    throw new TagAssociationError("TAG_RECORD_KIND_UNADMITTED", 400);
  }
  if (typeof id !== "string" || !isCanonicalId(id)) {
    throw new TagAssociationError("TAG_ASSOCIATION_ID_INVALID", 400);
  }
  const recordKind = kind as TagRecordKind;
  const authority: RecordAuthority = authorities[recordKind];
  const target = Object.freeze({kind: recordKind, id});
  const actor = Object.freeze({
    actorId: parseCanonicalId<"access_user">(context.actor.subject),
    requestId: context.requestId,
    environment: context.environment,
  });
  return Object.freeze({
    target,
    authorizedRecord: (db: D1Database, mode: "view" | "manage") =>
      authority.authorizedRecord(db, actor, target, mode),
    commitFence: (db: D1Database, replay: TagCommandContext["replay"]) =>
      authority.commitFence(db, {...actor, replay}, target),
  });
}
