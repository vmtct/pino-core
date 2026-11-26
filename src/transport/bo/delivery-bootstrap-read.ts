import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import type { BoAccessRequest } from "./bo-transport";
import { parseCanonicalId } from "../../platform/ids/canonical-id";
import { projectRunningClassAudit } from "./running-class-audit-projection";

export interface DeliveryBootstrapReadResult {
  status: number;
  body: { data: unknown };
}

export async function dispatchDeliveryBootstrapRead(
  env: Env,
  access: AccessService,
  principal: AccessPrincipal,
  request: BoAccessRequest,
): Promise<DeliveryBootstrapReadResult | null> {
  const method = request.method.toUpperCase();
  const path = request.path.replace(/^\/+|\/+$/g, "");
  if (path !== "delivery/bootstrap-state") return null;
  if (method !== "GET") return null;

  const centerId = request.resource?.centerId ? parseCanonicalId<"center">(request.resource.centerId) : null;
  await access.authorizeSurface(principal, "BO", centerId ? { centerId } : {});
  if (centerId) await access.authorize(principal, "membership.subscription.view", { centerId });
  else await access.authorize(principal, "bo.operations.view", {});

  const now = new Date().toISOString();
  const [centers, paths, spaces, classes, blocks, terms, weeks, sessions, policyStreams] = await Promise.all([
    env.DB.prepare(`SELECT id,center_key centerKey,display_name displayName,time_zone timeZone,status FROM centers WHERE (? IS NULL OR id=?) ORDER BY center_key,id`).bind(centerId,centerId).all(),
    env.DB.prepare(`SELECT id,code,display_name displayName,status,version FROM path_programs ORDER BY code,id`).all(),
    env.DB.prepare(`SELECT id,center_id centerId,code,display_name displayName,optimal_concurrent_capacity optimalConcurrentCapacity,hard_concurrent_capacity hardConcurrentCapacity,status,version FROM learning_spaces WHERE (? IS NULL OR center_id=?) ORDER BY center_id,code,id`).bind(centerId,centerId).all(),
    env.DB.prepare(`SELECT id,center_id centerId,path_program_id pathProgramId,learning_space_id learningSpaceId,operational_name operationalName,weekday_iso weekdayIso,window_starts_local windowStartsLocal,window_ends_local windowEndsLocal,delivery_topology deliveryTopology,default_participation_minutes defaultParticipationMinutes,optimal_concurrent_capacity optimalConcurrentCapacity,hard_concurrent_capacity hardConcurrentCapacity,status,version,created_at createdAt,updated_at updatedAt FROM running_classes WHERE (? IS NULL OR center_id=?) ORDER BY center_id,path_program_id,weekday_iso,window_starts_local,id`).bind(centerId,centerId).all(),
    env.DB.prepare(`SELECT b.id,b.running_class_id runningClassId,b.block_kind blockKind,b.starts_offset_minutes startsOffsetMinutes,b.ends_offset_minutes endsOffsetMinutes,b.shared_block_key sharedBlockKey,b.label FROM running_class_blocks b JOIN running_classes rc ON rc.id=b.running_class_id WHERE (? IS NULL OR rc.center_id=?) ORDER BY b.running_class_id,b.starts_offset_minutes,b.id`).bind(centerId,centerId).all(),
    env.DB.prepare(`SELECT t.id,t.center_id centerId,t.code,t.display_name displayName,t.start_date startDate,t.end_date endDate,t.updated_at updatedAt,(SELECT COUNT(*) FROM term_weeks w WHERE w.term_id=t.id) weekCount FROM terms t WHERE t.scope_type='CENTER' AND (? IS NULL OR t.center_id=?) ORDER BY t.start_date,t.code,t.id`).bind(centerId,centerId).all(),
    env.DB.prepare(`SELECT w.id,w.term_id termId,w.code,w.ordinal,w.start_date startDate,w.end_date endDate,w.rhythm_key rhythmKey,w.updated_at updatedAt FROM term_weeks w JOIN terms t ON t.id=w.term_id WHERE t.scope_type='CENTER' AND (? IS NULL OR t.center_id=?) ORDER BY w.term_id,w.ordinal,w.code,w.id`).bind(centerId,centerId).all(),
    env.DB.prepare(`SELECT id,center_id centerId,path_program_id pathProgramId,learning_space_id learningSpaceId,running_class_id runningClassId,primary_syllabus_id primarySyllabusId,learning_syllabus_version_id learningSyllabusVersionId,local_date localDate,scheduled_starts_local startsLocal,scheduled_ends_local endsLocal,scheduled_starts_at startsAt,scheduled_ends_at endsAt,time_zone timeZone,delivery_topology deliveryTopology,optimal_concurrent_capacity optimalConcurrentCapacity,hard_concurrent_capacity hardConcurrentCapacity,status,version FROM sessions WHERE scheduled_ends_at>=? AND (? IS NULL OR center_id=?) ORDER BY scheduled_starts_at,id LIMIT 100`).bind(now,centerId,centerId).all(),
    env.DB.prepare(`
      SELECT
        s.id streamId,s.target_type targetType,s.target_id targetId,s.revision,
        (SELECT id FROM policy_versions d WHERE d.stream_id=s.id AND d.stored_state='DRAFT' ORDER BY d.version DESC,d.id LIMIT 1) draftVersionId,
        (SELECT version FROM policy_versions d WHERE d.stream_id=s.id AND d.stored_state='DRAFT' ORDER BY d.version DESC,d.id LIMIT 1) draftVersion,
        (SELECT payload_json FROM policy_versions d WHERE d.stream_id=s.id AND d.stored_state='DRAFT' ORDER BY d.version DESC,d.id LIMIT 1) draftPayloadJson,
        (SELECT id FROM policy_versions p WHERE p.stream_id=s.id AND p.stored_state='PUBLISHED' AND p.effective_from<=? AND (p.effective_until IS NULL OR p.effective_until>?) ORDER BY p.effective_from DESC,p.id LIMIT 1) publishedVersionId,
        (SELECT version FROM policy_versions p WHERE p.stream_id=s.id AND p.stored_state='PUBLISHED' AND p.effective_from<=? AND (p.effective_until IS NULL OR p.effective_until>?) ORDER BY p.effective_from DESC,p.id LIMIT 1) publishedVersion,
        (SELECT effective_from FROM policy_versions p WHERE p.stream_id=s.id AND p.stored_state='PUBLISHED' AND p.effective_from<=? AND (p.effective_until IS NULL OR p.effective_until>?) ORDER BY p.effective_from DESC,p.id LIMIT 1) effectiveFrom,
        (SELECT effective_until FROM policy_versions p WHERE p.stream_id=s.id AND p.stored_state='PUBLISHED' AND p.effective_from<=? AND (p.effective_until IS NULL OR p.effective_until>?) ORDER BY p.effective_from DESC,p.id LIMIT 1) effectiveUntil,
        (SELECT payload_json FROM policy_versions p WHERE p.stream_id=s.id AND p.stored_state='PUBLISHED' AND p.effective_from<=? AND (p.effective_until IS NULL OR p.effective_until>?) ORDER BY p.effective_from DESC,p.id LIMIT 1) publishedPayloadJson
      FROM policy_streams s
      WHERE s.domain='delivery' AND s.policy_key='materialization.v1' AND (? IS NULL OR (s.target_type='CENTER' AND s.target_id=?))
      ORDER BY CASE s.target_type WHEN 'CENTER' THEN 0 ELSE 1 END,s.target_id,s.id
    `).bind(now,now,now,now,now,now,now,now,now,now,centerId,centerId).all(),
  ]);

  const classRows:Record<string,unknown>[] = centerId ? await projectRunningClassAudit(env,access,principal,centerId,classes.results) : classes.results.map(({createdAt,updatedAt,...row})=>{void createdAt;void updatedAt;return row;});

  return {
    status: 200,
    body: {
      data: {
        asOf: now,
        centers: centers.results,
        paths: paths.results,
        learningSpaces: spaces.results,
        activeLearningSpaces: spaces.results.filter((row) => row.status === "ACTIVE"),
        runningClasses: classRows,
        activeRunningClasses: classRows.filter((row) => row.status === "ACTIVE" && spaces.results.some((space) => space.id === row.learningSpaceId && space.status === "ACTIVE")),
        runningClassBlocks: blocks.results,
        terms: terms.results,
        termWeeks: weeks.results,
        upcomingSessions: sessions.results,
        materializationPolicyStreams: policyStreams.results.map((row) => normalizePolicyStream(row)),
      },
    },
  };
}

function normalizePolicyStream(row: Record<string, unknown>) {
  const draftValue = parseJson(row.draftPayloadJson);
  const publishedValue = parseJson(row.publishedPayloadJson);
  const rest = Object.fromEntries(
    Object.entries(row).filter(([key]) => key !== "draftPayloadJson" && key !== "publishedPayloadJson"),
  );
  return { ...rest, draftValue, publishedValue };
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return null;
  try { return JSON.parse(value) as unknown; } catch { return null; }
}
