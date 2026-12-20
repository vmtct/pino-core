// PAP-2340: fail-closed bootstrap admission and role boundary.
import { test } from "vitest";
import assert from "node:assert/strict";
import { validateManagerBootstrapConfig } from "./pap2340-staging-manager-bootstrap";

const baseline = {
  PINO_TARGET_ENV: "staging",
  D1_DATABASE_ID: "a1eb92f1-66b8-4f03-a01b-73dfec1480f4",
  PAP2340_ADMISSION: "RESTORE_STAGING_MANAGER_CENTER_ONLY",
  PAP2340_MANAGER_EMAIL: "manager@example.test",
  PAP2340_MANAGER_DISPLAY_NAME: "Synthetic Staging Manager",
  PAP2340_MANAGER_PASSWORD: "synthetic-only-strong-password",
  STAFF_PASSWORD_PEPPER: "x".repeat(40),
  CLOUDFLARE_API_TOKEN: "synthetic-token",
  CLOUDFLARE_ACCOUNT_ID: "synthetic-account",
  PAP2340_MANAGER_PERMISSION_KEYS: JSON.stringify(["identity.person_account.view"]),
};
test("PAP-2340 rejects production and wrong D1", () => {
  assert.throws(()=>validateManagerBootstrapConfig({...baseline,PINO_TARGET_ENV:"production"}),/STAGING_ONLY/);
  assert.throws(()=>validateManagerBootstrapConfig({...baseline,D1_DATABASE_ID:"other"}),/STAGING_ONLY/);
});
test("PAP-2340 requires explicit admission, managed secrets and grants", () => {
  assert.throws(()=>validateManagerBootstrapConfig({...baseline,PAP2340_ADMISSION:""}),/ADMISSION/);
  assert.throws(()=>validateManagerBootstrapConfig({...baseline,PAP2340_MANAGER_DISPLAY_NAME:""}),/DISPLAY_NAME/);
  assert.throws(()=>validateManagerBootstrapConfig({...baseline,PAP2340_MANAGER_PASSWORD:""}),/SECRET/);
  assert.throws(()=>validateManagerBootstrapConfig({...baseline,PAP2340_MANAGER_PERMISSION_KEYS:"[]"}),/ALLOWLIST/);
});
test("PAP-2340 blocks role administration and duplicate grants", () => {
  assert.throws(()=>validateManagerBootstrapConfig({...baseline,PAP2340_MANAGER_PERMISSION_KEYS:'["access.role.assign"]'}),/UNSAFE/);
  assert.throws(()=>validateManagerBootstrapConfig({...baseline,PAP2340_MANAGER_PERMISSION_KEYS:'["identity.person_account.view","identity.person_account.view"]'}),/ALLOWLIST/);
});
test("PAP-2340 accepts narrow BO Center permission", () => {
  assert.deepEqual(validateManagerBootstrapConfig(baseline).keys,["identity.person_account.view"]);
});
