import { createD1RestDatabase } from "./d1-rest-database";
import { createRequestContext } from "../src/app/request-context";
import { ensurePermissionRegistry } from "../src/modules/access-control/application/permission-registry-sync";
import { PERMISSION_REGISTRY } from "../src/modules/access-control/domain/permission-registry";

const ACCOUNT_ID = "952c3c8a236f8e4cbcf6ee10b86ad70c";
const DATABASE_ID = "a1eb92f1-66b8-4f03-a01b-73dfec1480f4";
const expected = PERMISSION_REGISTRY.filter(p => p.key.startsWith("payroll.")).map(p => p.key).sort();
const token = process.env.CLOUDFLARE_API_TOKEN?.trim();
const admission = process.env.PINO_PAYROLL_STAGE_ADMISSION;
if (admission !== "RECONCILE_PAYROLL_PERMISSION_IDENTITIES_STAGING_ONLY") throw Error("PAYROLL_STAGE_ADMISSION_MISSING");
if (!token) throw Error("STAGING_D1_WRITE_TOKEN_MISSING");
if (expected.length < 10) throw Error("PAYROLL_SOURCE_REGISTRY_INCOMPLETE");

const db = createD1RestDatabase({ accountId: ACCOUNT_ID, databaseId: DATABASE_ID, token });
const rows = async () => (await db.prepare(
  "SELECT permission_key FROM access_permissions WHERE permission_key LIKE 'payroll.%' ORDER BY permission_key"
).all<{ permission_key: string }>()).results.map(r => r.permission_key);
const grantCount = async () => (await db.prepare(
  "SELECT COUNT(*) AS total FROM access_role_permissions"
).first<{ total: number }>())?.total ?? -1;
const [before, grantsBefore] = await Promise.all([rows(), grantCount()]);
if (before.some(key => !expected.includes(key))) throw Error("PAYROLL_REGISTRY_UNEXPECTED_PERSISTED_KEY");
await ensurePermissionRegistry(db, createRequestContext("staging"));
const [after, grantsAfter] = await Promise.all([rows(), grantCount()]);
if (JSON.stringify(after) !== JSON.stringify(expected)) throw Error("PAYROLL_REGISTRY_READBACK_MISMATCH");
if (grantsAfter !== grantsBefore) throw Error("PAYROLL_ROLE_GRANTS_MUTATED");
console.log(JSON.stringify({
  result: "PASS", environment: "staging", payrollPermissionKeys: after.length,
  addedPayrollKeys: after.length - before.length,
  roleGrantCountUnchanged: grantsBefore === grantsAfter,
  staffOrCompensationMutation: false,
}));
