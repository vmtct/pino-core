// PAP-2340 / Epic PAP-1832 — Staging-only Manager credential recovery.
// No legacy fixture backfill; role permissions must be explicitly approved.
import { createD1RestDatabase } from "./d1-rest-database";
import { createRequestContext } from "../src/app/request-context";
import { createCanonicalId } from "../src/platform/ids/canonical-id";
import { D1AtomicWriter } from "../src/platform/persistence/atomic-writer";
import { AuditRepository } from "../src/platform/audit/audit-repository";
import { createAuditEvent } from "../src/platform/audit/audit-factory";
import { getPermissionDefinition } from "../src/modules/access-control/domain/permission-registry";
import { prepareStaffPasswordMaterial, prepareNewStaffPasswordCredential } from "../src/modules/access-control/application/staff-password-service";

export function validateManagerBootstrapConfig(env: NodeJS.ProcessEnv) {
  if (env.PINO_TARGET_ENV !== "staging" || env.D1_DATABASE_ID !== "a1eb92f1-66b8-4f03-a01b-73dfec1480f4")
    throw new Error("PAP2340_STAGING_ONLY");
  if (env.PAP2340_ADMISSION !== "RESTORE_STAGING_MANAGER_CENTER_ONLY")
    throw new Error("PAP2340_EXPLICIT_ADMISSION_REQUIRED");
  const email = env.PAP2340_MANAGER_EMAIL?.trim().toLowerCase();
  const password = env.PAP2340_MANAGER_PASSWORD;
  const pepper = env.STAFF_PASSWORD_PEPPER;
  if (!email || !password || !pepper || !env.CLOUDFLARE_API_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID)
    throw new Error("PAP2340_MISSING_MANAGED_SECRET");
  const keys = JSON.parse(env.PAP2340_MANAGER_PERMISSION_KEYS || "[]") as unknown;
  if (!Array.isArray(keys) || !keys.length || !keys.every(k => typeof k === "string") || new Set(keys).size !== keys.length)
    throw new Error("PAP2340_EXPLICIT_PERMISSION_ALLOWLIST_REQUIRED");
  for (const key of keys) {
    const def = getPermissionDefinition(key);
    if (!def || !def.allowedScopes.includes("CENTER") || !["BO", "BOTH"].includes(def.surfaceApplicability) ||
        key.startsWith("access.role.") || key.startsWith("access.permission.") || key.startsWith("access.user."))
      throw new Error("PAP2340_UNSAFE_MANAGER_PERMISSION:" + key);
  }
  return { email, password, pepper, keys: keys as string[] };
}

export async function restoreStagingManager(env: NodeJS.ProcessEnv = process.env) {
  const config = validateManagerBootstrapConfig(env);
  const db = createD1RestDatabase({accountId: env.CLOUDFLARE_ACCOUNT_ID!, databaseId: env.D1_DATABASE_ID!, token: env.CLOUDFLARE_API_TOKEN!});
  const existing = await db.prepare("SELECT user_id FROM access_staff_password_credentials WHERE lower(login_identifier)=?").bind(config.email).first<{user_id:string}>();
  if (existing) return {status:"ALREADY_PRESENT", productionMutation:false};
  const center = await db.prepare("SELECT id FROM centers WHERE center_key='can-tho' AND status='active'").first<{id:string}>();
  if (!center) throw new Error("PAP2340_CENTER_MISSING");
  const founder = await db.prepare("SELECT founder_user_id FROM access_bootstrap_state WHERE bootstrap_key='founder-v1'").first<{founder_user_id:string}>();
  if (!founder) throw new Error("PAP2340_FOUNDER_MISSING");
  const role = await db.prepare("SELECT id FROM access_roles WHERE role_key='pino-center-manager-staging'").first<{id:string}>();
  if (role) throw new Error("PAP2340_PARTIAL_ROLE_STATE_MANUAL_REVIEW");
  const permissionRows = await db.prepare("SELECT id,permission_key FROM access_permissions").all<{id:string;permission_key:string}>();
  const permissionMap = new Map(permissionRows.results.map(p=>[p.permission_key,p.id]));
  if (config.keys.some(key=>!permissionMap.has(key))) throw new Error("PAP2340_PERMISSION_REGISTRY_DRIFT");
  const userId = createCanonicalId<"access_user">();
  const roleId = createCanonicalId<"access_role">();
  const assignmentId = createCanonicalId<"access_role_assignment">();
  const at = new Date().toISOString();
  const material = await prepareStaffPasswordMaterial(config.email,config.password,config.pepper);
  const ctx = createRequestContext("staging");
  const statements = [
    db.prepare("INSERT INTO access_users(id,staff_member_id,status,created_at,updated_at) VALUES (?,NULL,'active',?,?)").bind(userId,at,at),
    db.prepare("INSERT INTO access_roles(id,role_key,display_name,role_type,status,description,created_at,updated_at,archived_at) VALUES (?,'pino-center-manager-staging','Staging Center Manager','custom','active','PAP-2340 staging-only recovery',?,?,NULL)").bind(roleId,at,at),
    ...config.keys.map(key=>db.prepare("INSERT INTO access_role_permissions(role_id,permission_id,granted_at) VALUES (?,?,?)").bind(roleId,permissionMap.get(key)!,at)),
    db.prepare("INSERT INTO access_role_assignments(id,user_id,role_id,scope_type,scope_id,effective_from,effective_until,status,created_at,created_by_user_id,removed_at,removed_by_user_id) VALUES (?,?,?,'CENTER',?,?,NULL,'active',?,?,NULL,NULL)").bind(assignmentId,userId,roleId,center.id,at,at,founder.founder_user_id),
    prepareNewStaffPasswordCredential(db,userId,material,at),
    new AuditRepository(db).prepareAppend(createAuditEvent(ctx,"ACCESS_ROLE_ASSIGNED","access_role_assignment",assignmentId,{jira:"PAP-2340",roleKey:"pino-center-manager-staging",scopeType:"CENTER",permissionKeys:config.keys,bootstrap:true},{type:"system",id:null},at)),
    new AuditRepository(db).prepareAppend(createAuditEvent(ctx,"ACCESS_STAFF_PASSWORD_PROVISIONED","access_user",userId,{jira:"PAP-2340",bootstrap:true},{type:"system",id:null},at)),
  ];
  await new D1AtomicWriter(db).commit(statements);
  return {status:"CREATED",permissionCount:config.keys.length,productionMutation:false};
}

if (process.argv[1]?.replaceAll("\\","/").endsWith("/pap2340-staging-manager-bootstrap.ts"))
  restoreStagingManager().then(r=>console.log(JSON.stringify(r))).catch(e=>{console.error(e instanceof Error?e.message:"PAP2340_FAILED");process.exitCode=1;});
