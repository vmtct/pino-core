import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import type { BoAccessRequest } from "./bo-transport";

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

  await access.authorizeSurface(principal, "BO", {});
  await access.authorize(principal, "bo.operations.view", {});

  const now = new Date().toISOString();
  const [centers, paths, spaces, classes, terms, weeks, sessions, policies] = await Promise.all([
    env.DB.prepare(`SELECT id,center_key centerKey,display_name displayName,time_zone timeZone,status FROM centers ORDER BY center_key,id`).all(),
    env.DB.prepare(`SELECT id,code,display_name displayName,status,version FROM path_programs ORDER BY code,id`).all(),
    env.DB.prepare(`SELECT id,center_id centerId,code,display_name displayName,optimal_concurrent_capacity optimalConcurrentCapacity,hard_concurrent_capacity hardConcurrentCapacity,status,version FROM learning_spaces ORDER BY center_id,code,id`).all(),
    env.DB.prepare(`SELECT id,center_id centerId,path_program_id pathProgramId,learning_space_id learningSpaceId,operational_name operationalName,weekday_iso weekdayIso,window_starts_local windowStartsLocal,window_ends_local windowEndsLocal,delivery_topology deliveryTopology,default_participation_minutes defaultParticipationMinutes,optimal_concurrent_capacity optimalConcurrentCapacity,hard_concurrent_capacity hardConcurrentCapacity,status,version FROM running_classes ORDER BY center_id,path_program_id,weekday_iso,window_starts_local,id`).all(),
    env.DB.prepare(`SELECT t.id,t.center_id centerId,t.code,t.display_name displayName,t.start_date startDate,t.end_date endDate,(SELECT COUNT(*) FROM term_weeks w WHERE w.term_id=t.id) weekCount FROM terms t ORDER BY t.start_date,t.code,t.id`).all(),
    env.DB.prepare(`SELECT id,term_id termId,code,ordinal,start_date startDate,end_date endDate,rhythm_key rhythmKey FROM term_weeks ORDER BY term_id,ordinal,code,id`).all(),
    env.DB.prepare(`SELECT id,center_id centerId,path_program_id pathProgramId,learning_space_id learningSpaceId,running_class_id runningClassId,local_date localDate,scheduled_starts_local startsLocal,scheduled_ends_local endsLocal,scheduled_starts_at startsAt,scheduled_ends_at endsAt,time_zone timeZone,delivery_topology deliveryTopology,optimal_concurrent_capacity optimalConcurrentCapacity,hard_concurrent_capacity hardConcurrentCapacity,status,version FROM sessions WHERE scheduled_ends_at>=? ORDER BY scheduled_starts_at,id LIMIT 100`).bind(now).all(),
    env.DB.prepare(`SELECT s.id streamId,s.target_type targetType,s.target_id targetId,s.revision,v.id versionId,v.version,v.effective_from effectiveFrom,v.effective_until effectiveUntil,v.payload_json payloadJson FROM policy_streams s JOIN policy_versions v ON v.stream_id=s.id WHERE s.domain='delivery' AND s.policy_key='materialization.v1' AND v.stored_state='PUBLISHED' AND v.effective_from<=? AND (v.effective_until IS NULL OR v.effective_until>?) ORDER BY CASE s.target_type WHEN 'CENTER' THEN 0 ELSE 1 END,s.target_id,v.effective_from DESC,v.id`).bind(now,now).all(),
  ]);

  return {
    status: 200,
    body: {
      data: {
        asOf: now,
        centers: centers.results,
        paths: paths.results,
        learningSpaces: spaces.results,
        runningClasses: classes.results,
        terms: terms.results,
        termWeeks: weeks.results,
        upcomingSessions: sessions.results,
        materializationPolicies: policies.results.map((row) => normalizePolicy(row as Record<string, unknown>)),
      },
    },
  };
}

function normalizePolicy(row: Record<string, unknown>) {
  let value: unknown = null;
  try { value = JSON.parse(String(row.payloadJson)); } catch { value = null; }
  const { payloadJson: _payloadJson, ...rest } = row;
  return { ...rest, value };
}
