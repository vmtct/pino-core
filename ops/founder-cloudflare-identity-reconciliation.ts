export interface FounderIdentityMetrics {
  founder_bootstrap_rows: number;
  founder_identity_role_healthy: number;
  founder_global_assignments: number;
  founder_user_id: string | null;
  founder_cloudflare_identity_rows: number;
  founder_exact_email_identity_rows: number;
  conflicting_email_rows: number;
  bound_subject_rows: number;
  reconcile_audit_rows: number;
}

const PREFLIGHT_SQL = `
SELECT
  (SELECT COUNT(*) FROM access_bootstrap_state WHERE bootstrap_key='founder-v1') founder_bootstrap_rows,
  (SELECT COUNT(*) FROM access_bootstrap_state b
    JOIN access_users u ON u.id=b.founder_user_id AND u.status='active'
    JOIN access_roles r ON r.id=b.founder_role_id AND r.role_key='founder' AND r.role_type='system' AND r.status='active'
    WHERE b.bootstrap_key='founder-v1') founder_identity_role_healthy,
  (SELECT COUNT(*) FROM access_bootstrap_state b
    JOIN access_role_assignments a ON a.user_id=b.founder_user_id AND a.role_id=b.founder_role_id
      AND a.status='active' AND a.scope_type='GLOBAL' AND a.scope_id IS NULL
      AND a.effective_from <= strftime('%Y-%m-%dT%H:%M:%fZ','now')
      AND (a.effective_until IS NULL OR a.effective_until > strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    WHERE b.bootstrap_key='founder-v1') founder_global_assignments,
  (SELECT founder_user_id FROM access_bootstrap_state WHERE bootstrap_key='founder-v1') founder_user_id,
  (SELECT COUNT(*) FROM access_user_external_identities i
    JOIN access_bootstrap_state b ON b.bootstrap_key='founder-v1' AND i.user_id=b.founder_user_id
    WHERE i.provider='cloudflare_access') founder_cloudflare_identity_rows,
  (SELECT COUNT(*) FROM access_user_external_identities i
    JOIN access_bootstrap_state b ON b.bootstrap_key='founder-v1'
      AND i.user_id=b.founder_user_id AND i.normalized_email=b.normalized_email
    WHERE i.provider='cloudflare_access') founder_exact_email_identity_rows,
  (SELECT COUNT(*) FROM access_user_external_identities i
    JOIN access_bootstrap_state b ON b.bootstrap_key='founder-v1'
      AND i.normalized_email=b.normalized_email AND i.user_id<>b.founder_user_id
    WHERE i.provider='cloudflare_access') conflicting_email_rows,
  (SELECT COUNT(*) FROM access_user_external_identities i
    JOIN access_bootstrap_state b ON b.bootstrap_key='founder-v1'
      AND i.user_id=b.founder_user_id AND i.normalized_email=b.normalized_email
    WHERE i.provider='cloudflare_access' AND i.provider_subject IS NOT NULL) bound_subject_rows,
  (SELECT COUNT(*) FROM audit_events WHERE action='ACCESS_FOUNDER_CLOUDFLARE_IDENTITY_RECONCILED' AND environment='production') reconcile_audit_rows;
`;

export function preflightPayload(): { sql: string } { return { sql: PREFLIGHT_SQL }; }

export function classify(metrics: FounderIdentityMetrics): "READY" | "ALREADY_APPLIED" | "BLOCKED" {
  if (metrics.founder_bootstrap_rows !== 1 || metrics.founder_identity_role_healthy !== 1 || metrics.founder_global_assignments !== 1 || !metrics.founder_user_id || metrics.conflicting_email_rows !== 0) return "BLOCKED";
  if (metrics.founder_cloudflare_identity_rows === 1 && metrics.founder_exact_email_identity_rows === 1) return "ALREADY_APPLIED";
  if (metrics.founder_cloudflare_identity_rows === 0 && metrics.founder_exact_email_identity_rows === 0) return "READY";
  return "BLOCKED";
}

function sqlLiteral(value: string): string { return `'${value.replaceAll("'", "''")}'`; }
const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
function isCanonicalId(value: string): boolean { return UUID_V7_PATTERN.test(value); }
function createCanonicalId(now = Date.now()): string {
  if (!Number.isSafeInteger(now) || now < 0 || now > 0xffffffffffff) throw new RangeError("UUIDv7 timestamp must fit in 48 bits");
  const bytes = crypto.getRandomValues(new Uint8Array(16)); let timestamp = now;
  for (let index = 5; index >= 0; index -= 1) { bytes[index] = timestamp % 256; timestamp = Math.floor(timestamp / 256); }
  bytes[6] = 0x70 | (bytes[6]! & 0x0f); bytes[8] = 0x80 | (bytes[8]! & 0x3f);
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

export function buildMutationSql(founderUserId: string, occurredAt: string, coreSha: string): string {
  if (!isCanonicalId(founderUserId)) throw new Error("Founder user id is invalid");
  if (Number.isNaN(Date.parse(occurredAt))) throw new Error("occurredAt is invalid");
  if (!/^[0-9a-f]{40}$/.test(coreSha)) throw new Error("Core SHA is invalid");
  const identityId=createCanonicalId(), auditId=createCanonicalId(), requestId=createCanonicalId();
  const founder=sqlLiteral(founderUserId), at=sqlLiteral(occurredAt), identity=sqlLiteral(identityId), audit=sqlLiteral(auditId), request=sqlLiteral(requestId), sha=sqlLiteral(coreSha);
  const guard=[
    `(SELECT COUNT(*) FROM access_bootstrap_state WHERE bootstrap_key='founder-v1' AND founder_user_id=${founder})=1`,
    `EXISTS(SELECT 1 FROM access_bootstrap_state b JOIN access_users u ON u.id=b.founder_user_id AND u.status='active' JOIN access_roles r ON r.id=b.founder_role_id AND r.role_key='founder' AND r.role_type='system' AND r.status='active' WHERE b.bootstrap_key='founder-v1' AND b.founder_user_id=${founder})`,
    `(SELECT COUNT(*) FROM access_bootstrap_state b JOIN access_role_assignments a ON a.user_id=b.founder_user_id AND a.role_id=b.founder_role_id AND a.status='active' AND a.scope_type='GLOBAL' AND a.scope_id IS NULL AND a.effective_from<=${at} AND (a.effective_until IS NULL OR a.effective_until>${at}) WHERE b.bootstrap_key='founder-v1' AND b.founder_user_id=${founder})=1`,
    `NOT EXISTS(SELECT 1 FROM access_user_external_identities i WHERE i.provider='cloudflare_access' AND i.user_id=${founder})`,
    `NOT EXISTS(SELECT 1 FROM access_user_external_identities i JOIN access_bootstrap_state b ON b.bootstrap_key='founder-v1' WHERE i.provider='cloudflare_access' AND i.normalized_email=b.normalized_email)`,
  ].join(" AND ");
  const insertIdentity=`INSERT INTO access_user_external_identities(id,user_id,provider,provider_subject,normalized_email,created_at,bound_at) SELECT ${identity},b.founder_user_id,'cloudflare_access',NULL,b.normalized_email,${at},NULL FROM access_bootstrap_state b WHERE b.bootstrap_key='founder-v1' AND b.founder_user_id=${founder} AND (${guard});`;
  const completionGuard=[`EXISTS(SELECT 1 FROM access_user_external_identities i JOIN access_bootstrap_state b ON b.bootstrap_key='founder-v1' WHERE i.id=${identity} AND i.user_id=${founder} AND i.provider='cloudflare_access' AND i.normalized_email=b.normalized_email AND i.provider_subject IS NULL AND i.bound_at IS NULL)`,`(SELECT COUNT(*) FROM access_user_external_identities WHERE provider='cloudflare_access' AND user_id=${founder})=1`].join(" AND ");
  const insertAudit=`INSERT INTO audit_events(id,occurred_at,request_id,actor_type,actor_id,action,subject_type,subject_id,outcome,environment,payload_json,schema_version) VALUES(CASE WHEN (${completionGuard}) THEN ${audit} ELSE NULL END,${at},${request},'founder',NULL,'ACCESS_FOUNDER_CLOUDFLARE_IDENTITY_RECONCILED','access_user',${founder},'succeeded','production',json_object('provider','cloudflare_access','providerSubjectState','UNBOUND','coreSha',${sha},'actorSubject','github:vmtct/founder-cloudflare-identity-reconcile'),1);`;
  return [insertIdentity,insertAudit].join("\n");
}
export function mutationPayload(founderUserId:string,occurredAt:string,coreSha:string):{sql:string}{return{sql:buildMutationSql(founderUserId,occurredAt,coreSha)}}
function envJson<T>(name:string):T{const raw=process.env[name];if(!raw)throw new Error(`${name} is required`);return JSON.parse(raw) as T}
function runCli():void{const mode=process.argv[2];if(mode==='--emit-preflight-payload'){process.stdout.write(JSON.stringify(preflightPayload()));return;}if(mode==='--classify'){process.stdout.write(classify(envJson<FounderIdentityMetrics>('FOUNDER_IDENTITY_METRICS_JSON')));return;}if(mode==='--emit-mutation-payload'){process.stdout.write(JSON.stringify(mutationPayload(process.env.FOUNDER_USER_ID??'',process.env.OCCURRED_AT??'',process.env.CORE_SHA??'')));return;}throw new Error('Unknown Founder Cloudflare identity reconciliation CLI mode');}
if(import.meta.url===`file://${process.argv[1]}`)runCli();