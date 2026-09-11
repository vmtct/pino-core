import { createD1RestDatabase } from "./d1-rest-database";
import { INITIAL_CENTER_MEANING, ensureInitialCenter, matchesInitialCenterMeaning } from "../src/modules/center/application/bootstrap";
import { D1CenterRepository } from "../src/modules/center/infrastructure/d1/center-repository";
import { createRequestContext } from "../src/app/request-context";
import { createAuditEvent } from "../src/platform/audit/audit-factory";
import { AuditRepository } from "../src/platform/audit/audit-repository";
import { D1AtomicWriter } from "../src/platform/persistence/atomic-writer";
import { ensureFounderBootstrap } from "../src/modules/access-control/application/bootstrap";
import { prepareStaffPasswordMaterial } from "../src/modules/access-control/application/staff-password-service";

export type ResetEnvironment = "staging" | "production";
export interface SchemaRow { type: string; name: string; tbl_name: string }

const CONFIG_PATHS: Record<ResetEnvironment, string> = {
  staging: "ops/wrangler.pre-ga-staging-reset.jsonc",
  production: "ops/wrangler.pre-ga-production-reset.jsonc",
};

const RESET_TARGETS: Record<ResetEnvironment, { databaseName: string; databaseId: string }> = {
  staging: {
    databaseName: "pino-core-staging",
    databaseId: "a1eb92f1-66b8-4f03-a01b-73dfec1480f4",
  },
  production: {
    databaseName: "pino-core-prod",
    databaseId: "2f26900d-ffa0-40aa-9d4e-01b72eb4bd71",
  },
};

export function resetConfigPath(environment: ResetEnvironment): string {
  return CONFIG_PATHS[environment];
}

const SYSTEM_PREFIXES = ["sqlite_", "_cf_"] as const;

export function quoteIdentifier(value: string): string {
  return `"${value.replaceAll('"', '""')}"`;
}

export function isSystemSchemaName(name: string): boolean {
  return SYSTEM_PREFIXES.some((prefix) => name.startsWith(prefix));
}

function byName(a: SchemaRow, b: SchemaRow): number {
  return a.name.localeCompare(b.name);
}

export function buildSchemaWipeStatements(rows: SchemaRow[]): string[] {
  const userRows = rows.filter((row) => !isSystemSchemaName(row.name));
  const unsupported = userRows.filter((row) => !["table", "view", "index", "trigger"].includes(row.type));
  if (unsupported.length) {
    const names = unsupported.map((row) => `${row.type}:${row.name}`).join(",");
    throw new Error(`PRE_GA_RESET_UNSUPPORTED_SCHEMA_OBJECT:${names}`);
  }

  const views = userRows.filter((row) => row.type === "view").sort(byName);
  const tables = userRows.filter((row) => row.type === "table").sort(byName);
  if (!tables.some((row) => row.name === "d1_migrations")) {
    throw new Error("PRE_GA_RESET_MIGRATION_LEDGER_MISSING");
  }

  return [
    "PRAGMA defer_foreign_keys = on",
    ...views.map((row) => `DROP VIEW IF EXISTS ${quoteIdentifier(row.name)}`),
    ...tables.map((row) => `DROP TABLE IF EXISTS ${quoteIdentifier(row.name)}`),
    "PRAGMA defer_foreign_keys = off",
  ];
}

function createResetDatabase(environment: ResetEnvironment, runtime = process.env): D1Database {
  const expected = RESET_TARGETS[environment];
  const databaseName = String(runtime.D1_DATABASE_NAME ?? "").trim();
  const databaseId = String(runtime.D1_DATABASE_ID ?? "").trim().toLowerCase();
  if (databaseName !== expected.databaseName) throw new Error("PRE_GA_RESET_DATABASE_NAME_MISMATCH");
  if (databaseId !== expected.databaseId) throw new Error("PRE_GA_RESET_DATABASE_ID_MISMATCH");
  return createD1RestDatabase({
    accountId: String(runtime.CLOUDFLARE_ACCOUNT_ID ?? ""),
    databaseId,
    token: String(runtime.CLOUDFLARE_API_TOKEN ?? ""),
  });
}

export async function wipePreGaSchema(
  environment: ResetEnvironment,
  dependencies: { database?: D1Database } = {},
) {
  const db = dependencies.database ?? createResetDatabase(environment);
  const schema = await db.prepare(
    "SELECT type,name,tbl_name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name",
  ).all<SchemaRow>();
  const statements = buildSchemaWipeStatements(schema.results);
  await db.batch(statements.map((statement) => db.prepare(statement)));

  const remaining = await db.prepare(
    "SELECT type,name,tbl_name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY type,name",
  ).all<SchemaRow>();
  if (remaining.results.length) {
    const names = remaining.results.map((row) => `${row.type}:${row.name}`).join(",");
    throw new Error(`PRE_GA_RESET_SCHEMA_NOT_EMPTY:${names}`);
  }

  return {
    status: "PASS" as const,
    droppedTables: schema.results.filter((row) => row.type === "table" && !isSystemSchemaName(row.name)).length,
    droppedViews: schema.results.filter((row) => row.type === "view" && !isSystemSchemaName(row.name)).length,
  };
}

export async function bootstrapPreGaCenter(
  environment: ResetEnvironment,
  dependencies: { database?: D1Database; now?: Date } = {},
) {
  const db = dependencies.database ?? createResetDatabase(environment);
  const center = await ensureInitialCenter(
    new D1CenterRepository(db),
    dependencies.now ?? new Date(),
  );
  if (!matchesInitialCenterMeaning(center)) {
    throw new Error("PRE_GA_RESET_CENTER_MEANING_DRIFT");
  }
  return {
    result: "PASS" as const,
    centerId: center.id,
    ...INITIAL_CENTER_MEANING,
  };
}

export async function canonicalizePreGaFounderCustody(
  environment: ResetEnvironment,
  dependencies: { database?: D1Database; now?: Date; runtime?: NodeJS.ProcessEnv } = {},
) {
  const runtime = dependencies.runtime ?? process.env;
  const db = dependencies.database ?? createResetDatabase(environment, runtime);
  const configuredEmail = String(runtime.PINO_PRODUCTION_SOURCE_PINO_BOOTSTRAP_FOUNDER_EMAIL ?? "").trim();
  const configuredPassword = String(runtime.PINO_PRODUCTION_SOURCE_PINO_BOOTSTRAP_FOUNDER_PASSWORD ?? "");
  const passwordPepper = String(runtime.PINO_PRODUCTION_SOURCE_STAFF_PASSWORD_PEPPER ?? "");
  if (!configuredEmail || !configuredPassword || !passwordPepper) {
    throw new Error("PRE_GA_RESET_FOUNDER_CUSTODY_SOURCE_UNAVAILABLE");
  }

  const context = createRequestContext(environment);
  const bootstrap = await ensureFounderBootstrap(db, context, configuredEmail);
  const material = await prepareStaffPasswordMaterial(configuredEmail, configuredPassword, passwordPepper);
  if (bootstrap.normalizedEmail !== material.loginIdentifier) {
    throw new Error("PRE_GA_RESET_FOUNDER_BOOTSTRAP_IDENTITY_MISMATCH");
  }

  const at = (dependencies.now ?? new Date()).toISOString();
  await new D1AtomicWriter(db).commit([
    db.prepare(`INSERT INTO access_staff_password_credentials(
      user_id,login_identifier,password_hash,password_salt,kdf,iterations,pepper_version,
      failed_attempt_count,locked_until,configured_at,updated_at,version
    ) VALUES(?,?,?,?,?,?,1,0,NULL,?,?,1)
    ON CONFLICT(user_id) DO UPDATE SET
      login_identifier=excluded.login_identifier,password_hash=excluded.password_hash,password_salt=excluded.password_salt,
      kdf=excluded.kdf,iterations=excluded.iterations,pepper_version=1,failed_attempt_count=0,locked_until=NULL,
      configured_at=excluded.configured_at,updated_at=excluded.updated_at,version=access_staff_password_credentials.version+1`).bind(
      bootstrap.founderUserId, material.loginIdentifier, material.passwordHash, material.passwordSalt, material.kdf, material.iterations, at, at,
    ),
    db.prepare(`UPDATE access_staff_sessions
      SET revoked_at=?,revocation_reason='PRE_GA canonical Founder custody activation',version=version+1
      WHERE user_id=? AND revoked_at IS NULL`).bind(at, bootstrap.founderUserId),
    new AuditRepository(db).prepareAppend(createAuditEvent(
      context,
      "ACCESS_STAFF_PASSWORD_PROVISIONED",
      "access_user",
      bootstrap.founderUserId,
      { bootstrap: true, authenticationMethod: "LOCAL_PASSWORD", source: "pre_ga_canonical_source_custody" },
      { type: "system", id: null },
      at,
    )),
  ]);

  const credential = await db.prepare(`SELECT login_identifier,password_hash,pepper_version FROM access_staff_password_credentials WHERE user_id=?`)
    .bind(bootstrap.founderUserId).first<{ login_identifier: string; password_hash: string; pepper_version: number }>();
  const sessions = await db.prepare(`SELECT COUNT(*) count FROM access_staff_sessions WHERE user_id=? AND revoked_at IS NULL`)
    .bind(bootstrap.founderUserId).first<{ count: number }>();
  if (!credential || credential.login_identifier !== material.loginIdentifier || credential.password_hash !== material.passwordHash || credential.pepper_version !== 1) {
    throw new Error("PRE_GA_RESET_FOUNDER_CREDENTIAL_POSTFLIGHT_MISMATCH");
  }
  if (Number(sessions?.count ?? -1) !== 0) {
    throw new Error("PRE_GA_RESET_PRECANONICAL_FOUNDER_SESSION_REMAINS");
  }

  return {
    result: "PASS" as const,
    founderUserId: bootstrap.founderUserId,
    normalizedEmail: bootstrap.normalizedEmail,
    credentialSource: "PINO_PRODUCTION_SOURCE",
    activeFounderSessions: 0,
  };
}

if (import.meta.url === new URL(process.argv[1] ?? "", "file:").href) {
  const command = process.argv[2];
  const environment = process.argv[3];
  const target = environment === "staging" || environment === "production" ? environment : null;
  const run = command === "wipe"
    ? wipePreGaSchema
    : command === "bootstrap-center"
      ? bootstrapPreGaCenter
      : command === "canonicalize-founder-custody"
        ? canonicalizePreGaFounderCustody
        : null;

  if (!run || !target) {
    console.error("usage: pre-ga-reset.ts wipe|bootstrap-center|canonicalize-founder-custody staging|production");
    process.exitCode = 2;
  } else {
    run(target).then((result) => console.log(JSON.stringify(result))).catch((error) => {
      console.error(error instanceof Error ? error.message : "PRE_GA_RESET_FAILED");
      process.exitCode = 1;
    });
  }
}
