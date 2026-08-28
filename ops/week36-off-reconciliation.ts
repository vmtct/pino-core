export const WEEK36 = {
  centerId: "01a02354-6be1-7c77-a2dd-513052a18b98",
  startsOnLocalDate: "2026-08-31",
  endsBeforeLocalDate: "2026-09-07",
  expectedSessions: 28,
  exclusionReason: "ACADEMIC_BREAK",
  exclusionDetail: "Founder-confirmed Week 36 OFF (2026-08-31 to 2026-09-06)",
  cancellationReason: "ACADEMIC_BREAK: Founder-confirmed Week 36 OFF (2026-08-31 to 2026-09-06)",
  actorSubject: "github:vmtct/week36-off-reconciliation",
} as const;

type D1Param = string | number | null;
export interface D1Query { sql: string; params?: D1Param[] }
export interface SessionVersion { id: string; version: number }
export interface ReadinessMetrics {
  total_sessions: number;
  scheduled_sessions: number;
  cancelled_sessions: number;
  cancelled_exact_reason: number;
  cancelled_by_founder: number;
  overlapping_exclusions: number;
  exact_house_break: number;
  learning_owners: number;
  participations: number;
  attendance_records: number;
  classroom_diaries: number;
  registrations_total: number;
  bookings_total: number;
  listings_total: number;
  claims_live: number;
  service_unit_movements: number;
  founder_active: number;
  founder_user_id: string | null;
}

const READINESS_SQL = `WITH target AS (
  SELECT id,status,cancellation_reason,cancelled_by_user_id FROM sessions
  WHERE center_id=? AND local_date>=? AND local_date<?
), founder AS (
  SELECT b.founder_user_id FROM access_bootstrap_state b
  JOIN access_users u ON u.id=b.founder_user_id
  WHERE b.bootstrap_key='founder-v1' AND u.status='active'
)
SELECT
  (SELECT COUNT(*) FROM target) total_sessions,
  (SELECT COUNT(*) FROM target WHERE status='SCHEDULED') scheduled_sessions,
  (SELECT COUNT(*) FROM target WHERE status='CANCELLED') cancelled_sessions,
  (SELECT COUNT(*) FROM target WHERE status='CANCELLED' AND cancellation_reason=?) cancelled_exact_reason,
  (SELECT COUNT(*) FROM target WHERE status='CANCELLED' AND cancelled_by_user_id=(SELECT founder_user_id FROM founder)) cancelled_by_founder,
  (SELECT COUNT(*) FROM calendar_exclusions e WHERE e.status='ACTIVE' AND e.center_id=? AND e.starts_on_local_date<? AND e.ends_before_local_date>?) overlapping_exclusions,
  (SELECT COUNT(*) FROM calendar_exclusions e WHERE e.status='ACTIVE' AND e.center_id=? AND e.scope_type='HOUSE' AND e.starts_on_local_date=? AND e.ends_before_local_date=? AND e.reason=? AND e.reason_detail=? AND e.created_by_user_id=(SELECT founder_user_id FROM founder)) exact_house_break,
  (SELECT COUNT(*) FROM session_learning_owners o JOIN target t ON t.id=o.session_id) learning_owners,
  (SELECT COUNT(*) FROM session_participations p JOIN target t ON t.id=p.session_id) participations,
  (SELECT COUNT(*) FROM attendance_records a JOIN session_participations p ON p.id=a.session_participation_id JOIN target t ON t.id=p.session_id) attendance_records,
  (SELECT COUNT(*) FROM classroom_diaries d JOIN session_participations p ON p.id=d.session_participation_id JOIN target t ON t.id=p.session_id) classroom_diaries,
  (SELECT COUNT(*) FROM registrations r JOIN target t ON t.id=r.session_id) registrations_total,
  (SELECT COUNT(*) FROM bookings b JOIN target t ON t.id=b.session_id) bookings_total,
  (SELECT COUNT(*) FROM open_studio_listings l JOIN target t ON t.id=l.session_id) listings_total,
  (SELECT COUNT(*) FROM open_studio_pass_claims c JOIN open_studio_listings l ON l.id=c.open_studio_listing_id JOIN target t ON t.id=l.session_id WHERE c.status IN ('RESERVED','CONSUMED')) claims_live,
  (SELECT COUNT(*) FROM service_unit_movements m JOIN target t ON t.id=m.session_id) service_unit_movements,
  (SELECT COUNT(*) FROM founder) founder_active,
  (SELECT founder_user_id FROM founder) founder_user_id;`;

const SESSION_SQL = `SELECT id,version FROM sessions
WHERE center_id=? AND local_date>=? AND local_date<? AND status='SCHEDULED'
ORDER BY id;`;

function readinessParams(): D1Param[] {
  return [
    WEEK36.centerId, WEEK36.startsOnLocalDate, WEEK36.endsBeforeLocalDate,
    WEEK36.cancellationReason,
    WEEK36.centerId, WEEK36.endsBeforeLocalDate, WEEK36.startsOnLocalDate,
    WEEK36.centerId, WEEK36.startsOnLocalDate, WEEK36.endsBeforeLocalDate,
    WEEK36.exclusionReason, WEEK36.exclusionDetail,
  ];
}

export function preflightPayload(): { batch: D1Query[] } {
  return {
    batch: [
      { sql: READINESS_SQL, params: readinessParams() },
      { sql: SESSION_SQL, params: [WEEK36.centerId, WEEK36.startsOnLocalDate, WEEK36.endsBeforeLocalDate] },
    ],
  };
}

export function isAlreadyApplied(metrics: ReadinessMetrics): boolean {
  return metrics.total_sessions === WEEK36.expectedSessions
    && metrics.scheduled_sessions === 0
    && metrics.cancelled_sessions === WEEK36.expectedSessions
    && metrics.cancelled_exact_reason === WEEK36.expectedSessions
    && metrics.cancelled_by_founder === WEEK36.expectedSessions
    && metrics.overlapping_exclusions === 1
    && metrics.exact_house_break === 1
    && dependenciesAreZero(metrics)
    && metrics.founder_active === 1;
}

export function assertReady(metrics: ReadinessMetrics, sessions: SessionVersion[]): void {
  if (metrics.total_sessions !== WEEK36.expectedSessions || metrics.scheduled_sessions !== WEEK36.expectedSessions) {
    throw new Error(`Expected exactly ${WEEK36.expectedSessions} scheduled Sessions in Week 36`);
  }
  if (metrics.cancelled_sessions !== 0 || metrics.overlapping_exclusions !== 0 || !dependenciesAreZero(metrics)) {
    throw new Error("Week 36 has conflicting persisted state or dependencies");
  }
  if (metrics.founder_active !== 1 || !metrics.founder_user_id) throw new Error("Founder actor is not uniquely active");
  validateSessions(sessions);
}

export function classify(metrics: ReadinessMetrics, sessions: SessionVersion[]): "READY" | "ALREADY_APPLIED" | "BLOCKED" {
  if (isAlreadyApplied(metrics)) return "ALREADY_APPLIED";
  try {
    assertReady(metrics, sessions);
    return "READY";
  } catch {
    return "BLOCKED";
  }
}

function dependenciesAreZero(metrics: ReadinessMetrics): boolean {
  return metrics.learning_owners === 0 && metrics.participations === 0
    && metrics.attendance_records === 0 && metrics.classroom_diaries === 0
    && metrics.registrations_total === 0 && metrics.bookings_total === 0
    && metrics.listings_total === 0 && metrics.claims_live === 0
    && metrics.service_unit_movements === 0;
}

function sqlLiteral(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function validateSessions(sessions: SessionVersion[]): void {
  if (sessions.length !== WEEK36.expectedSessions) throw new Error("Week 36 session count drifted");
  const ids = new Set<string>();
  for (const session of sessions) {
    if (!isCanonicalId(session.id) || !Number.isSafeInteger(session.version) || session.version < 1) {
      throw new Error("Week 36 session fingerprint is invalid");
    }
    if (ids.has(session.id)) throw new Error("Week 36 session fingerprint contains duplicates");
    ids.add(session.id);
  }
}

function fingerprintPredicate(sessions: SessionVersion[], versionOffset = 0): string {
  return sessions.map((session) => `(id=${sqlLiteral(session.id)} AND version=${session.version + versionOffset})`).join(" OR ");
}

function dependencyZeroSql(): string {
  const center = sqlLiteral(WEEK36.centerId);
  const start = sqlLiteral(WEEK36.startsOnLocalDate);
  const end = sqlLiteral(WEEK36.endsBeforeLocalDate);
  return [
    `NOT EXISTS(SELECT 1 FROM session_learning_owners o JOIN sessions s ON s.id=o.session_id WHERE s.center_id=${center} AND s.local_date>=${start} AND s.local_date<${end})`,
    `NOT EXISTS(SELECT 1 FROM session_participations p JOIN sessions s ON s.id=p.session_id WHERE s.center_id=${center} AND s.local_date>=${start} AND s.local_date<${end})`,
    `NOT EXISTS(SELECT 1 FROM registrations r JOIN sessions s ON s.id=r.session_id WHERE s.center_id=${center} AND s.local_date>=${start} AND s.local_date<${end})`,
    `NOT EXISTS(SELECT 1 FROM bookings b JOIN sessions s ON s.id=b.session_id WHERE s.center_id=${center} AND s.local_date>=${start} AND s.local_date<${end})`,
    `NOT EXISTS(SELECT 1 FROM open_studio_listings l JOIN sessions s ON s.id=l.session_id WHERE s.center_id=${center} AND s.local_date>=${start} AND s.local_date<${end})`,
    `NOT EXISTS(SELECT 1 FROM service_unit_movements m JOIN sessions s ON s.id=m.session_id WHERE s.center_id=${center} AND s.local_date>=${start} AND s.local_date<${end})`,
  ].join(" AND ");
}

function preconditionSql(sessions: SessionVersion[], founderUserId: string): string {
  const center = sqlLiteral(WEEK36.centerId);
  const start = sqlLiteral(WEEK36.startsOnLocalDate);
  const end = sqlLiteral(WEEK36.endsBeforeLocalDate);
  const founder = sqlLiteral(founderUserId);
  return [
    `(SELECT COUNT(*) FROM sessions WHERE center_id=${center} AND local_date>=${start} AND local_date<${end})=${WEEK36.expectedSessions}`,
    `(SELECT COUNT(*) FROM sessions WHERE center_id=${center} AND local_date>=${start} AND local_date<${end} AND status='SCHEDULED' AND (${fingerprintPredicate(sessions)}))=${WEEK36.expectedSessions}`,
    `NOT EXISTS(SELECT 1 FROM calendar_exclusions WHERE status='ACTIVE' AND center_id=${center} AND starts_on_local_date<${end} AND ends_before_local_date>${start})`,
    `EXISTS(SELECT 1 FROM access_bootstrap_state b JOIN access_users u ON u.id=b.founder_user_id WHERE b.bootstrap_key='founder-v1' AND b.founder_user_id=${founder} AND u.status='active')`,
    dependencyZeroSql(),
  ].join(" AND ");
}

export function buildMutationSql(sessions: SessionVersion[], founderUserId: string, occurredAt: string): string {
  validateSessions(sessions);
  if (!isCanonicalId(founderUserId)) throw new Error("Founder user id is invalid");
  if (Number.isNaN(Date.parse(occurredAt))) throw new Error("occurredAt is invalid");

  const exclusionId = createCanonicalId();
  const requestId = createCanonicalId();
  const exclusionAuditId = createCanonicalId();
  const completionAuditId = createCanonicalId();
  const sessionAuditIds = new Map(sessions.map((session) => [session.id, createCanonicalId()]));
  const ids = sessions.map((session) => sqlLiteral(session.id)).join(",");
  const auditCase = sessions.map((session) => `WHEN ${sqlLiteral(session.id)} THEN ${sqlLiteral(sessionAuditIds.get(session.id)!)} `).join("");
  const center = sqlLiteral(WEEK36.centerId);
  const start = sqlLiteral(WEEK36.startsOnLocalDate);
  const end = sqlLiteral(WEEK36.endsBeforeLocalDate);
  const founder = sqlLiteral(founderUserId);
  const at = sqlLiteral(occurredAt);
  const reason = sqlLiteral(WEEK36.cancellationReason);
  const actorSubject = sqlLiteral(WEEK36.actorSubject);

  const exclusionInsert = `INSERT INTO calendar_exclusions(id,center_id,scope_type,path_program_id,running_class_id,starts_on_local_date,ends_before_local_date,reason,reason_detail,status,version,created_by_user_id,created_at) VALUES(CASE WHEN (${preconditionSql(sessions, founderUserId)}) THEN ${sqlLiteral(exclusionId)} ELSE NULL END,${center},'HOUSE',NULL,NULL,${start},${end},${sqlLiteral(WEEK36.exclusionReason)},${sqlLiteral(WEEK36.exclusionDetail)},'ACTIVE',1,${founder},${at});`;
  const exclusionAudit = `INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(${sqlLiteral(exclusionAuditId)},${at},${sqlLiteral(requestId)},'founder',NULL,'delivery.calendar_exclusion_published','calendar_exclusion',${sqlLiteral(exclusionId)},'succeeded','production',json_object('centerId',${center},'scopeType','HOUSE','startsOnLocalDate',${start},'endsBeforeLocalDate',${end},'reason',${sqlLiteral(WEEK36.exclusionReason)},'actorSubject',${actorSubject}),1);`;
  const cancellationUpdate = `UPDATE sessions SET status='CANCELLED',cancelled_at=${at},cancelled_by_user_id=${founder},cancellation_reason=${reason},version=version+1,updated_at=${at} WHERE center_id=${center} AND local_date>=${start} AND local_date<${end} AND status='SCHEDULED' AND (${fingerprintPredicate(sessions)});`;
  const sessionAudits = `INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) SELECT CASE id ${auditCase}END,${at},${sqlLiteral(requestId)},'founder',NULL,'delivery.session_cancelled','session',id,'succeeded','production',json_object('beforeStatus','SCHEDULED','afterStatus','CANCELLED','reason',${reason},'actorSubject',${actorSubject}),1 FROM sessions WHERE id IN (${ids}) AND center_id=${center} AND local_date>=${start} AND local_date<${end} AND status='CANCELLED' AND cancellation_reason=${reason} AND cancelled_by_user_id=${founder};`;

  const finalCondition = [
    `(SELECT COUNT(*) FROM sessions WHERE center_id=${center} AND local_date>=${start} AND local_date<${end})=${WEEK36.expectedSessions}`,
    `(SELECT COUNT(*) FROM sessions WHERE center_id=${center} AND local_date>=${start} AND local_date<${end} AND status='CANCELLED' AND cancellation_reason=${reason} AND cancelled_by_user_id=${founder} AND (${fingerprintPredicate(sessions, 1)}))=${WEEK36.expectedSessions}`,
    `(SELECT COUNT(*) FROM calendar_exclusions WHERE id=${sqlLiteral(exclusionId)} AND status='ACTIVE' AND scope_type='HOUSE' AND starts_on_local_date=${start} AND ends_before_local_date=${end} AND reason=${sqlLiteral(WEEK36.exclusionReason)})=1`,
    `(SELECT COUNT(*) FROM audit_events WHERE request_id=${sqlLiteral(requestId)} AND action='delivery.session_cancelled')=${WEEK36.expectedSessions}`,
    `(SELECT COUNT(*) FROM audit_events WHERE request_id=${sqlLiteral(requestId)} AND action='delivery.calendar_exclusion_published')=1`,
    dependencyZeroSql(),
  ].join(" AND ");
  const completionGuard = `INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(CASE WHEN (${finalCondition}) THEN ${sqlLiteral(completionAuditId)} ELSE NULL END,${at},${sqlLiteral(requestId)},'founder',NULL,'delivery.week36_off_reconciled','center',${center},'succeeded','production',json_object('startsOnLocalDate',${start},'endsBeforeLocalDate',${end},'cancelledSessions',${WEEK36.expectedSessions},'calendarExclusionId',${sqlLiteral(exclusionId)},'actorSubject',${actorSubject}),1);`;

  return [exclusionInsert, exclusionAudit, cancellationUpdate, sessionAudits, completionGuard].join("\n");
}

export function mutationPayload(sessions: SessionVersion[], founderUserId: string, occurredAt: string): { sql: string } {
  return { sql: buildMutationSql(sessions, founderUserId, occurredAt) };
}

function envJson<T>(name: string): T {
  const raw = process.env[name];
  if (!raw) throw new Error(`${name} is required`);
  return JSON.parse(raw) as T;
}

function runCli(): void {
  const mode = process.argv[2];
  if (mode === "--emit-preflight-payload") {
    process.stdout.write(JSON.stringify(preflightPayload()));
    return;
  }
  if (mode === "--classify") {
    const metrics = envJson<ReadinessMetrics>("WEEK36_METRICS_JSON");
    const sessions = envJson<SessionVersion[]>("WEEK36_SESSIONS_JSON");
    process.stdout.write(classify(metrics, sessions));
    return;
  }
  if (mode === "--emit-mutation-payload") {
    const sessions = envJson<SessionVersion[]>("WEEK36_SESSIONS_JSON");
    const founderUserId = process.env.WEEK36_FOUNDER_USER_ID ?? "";
    const occurredAt = process.env.WEEK36_OCCURRED_AT ?? "";
    process.stdout.write(JSON.stringify(mutationPayload(sessions, founderUserId, occurredAt)));
    return;
  }
  throw new Error("Unknown Week 36 reconciliation CLI mode");
}


const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function isCanonicalId(value: string): boolean { return UUID_V7_PATTERN.test(value); }
function createCanonicalId(now = Date.now()): string {
  if (!Number.isSafeInteger(now) || now < 0 || now > 0xffffffffffff) throw new RangeError("UUIDv7 timestamp must fit in 48 bits");
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let timestamp = now;
  for (let index = 5; index >= 0; index -= 1) {
    bytes[index] = timestamp % 256;
    timestamp = Math.floor(timestamp / 256);
  }
  bytes[6] = 0x70 | (bytes[6]! & 0x0f);
  bytes[8] = 0x80 | (bytes[8]! & 0x3f);
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/ops/week36-off-reconciliation.ts")) runCli();
