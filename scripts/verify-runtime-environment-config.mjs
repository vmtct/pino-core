import { readFileSync } from "node:fs";

const config = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
const staging = config.env?.staging;
const production = config.env?.production;
const errors = [];

equal(config.vars?.APP_ENV, "development", "default APP_ENV");
equal(staging?.vars?.APP_ENV, "staging", "staging APP_ENV");
equal(production?.vars?.APP_ENV, "production", "production APP_ENV");
equal(staging?.vars?.PRIVATE_PORTFOLIO_READER_ENABLED, "true", "staging private Portfolio reader flag");
// PAP-2496: Staging-only; require explicit false for rollback because keep_vars retains omitted flags.
if (!["true", "false"].includes(staging?.vars?.AFTERSCHOOL_OWN_PROFILE_READ_ENABLED)) errors.push("staging own-profile read flag must be explicitly true or false");
for (const [name, environment] of [["development", config], ["production", production]]) {
  if (Object.hasOwn(environment?.vars ?? {}, "AFTERSCHOOL_OWN_PROFILE_READ_ENABLED")) errors.push(`${name} must not configure AFTERSCHOOL_OWN_PROFILE_READ_ENABLED`);
}
for (const [name, environment] of [["development", config], ["production", production]]) {
  if (Object.hasOwn(environment?.vars ?? {}, "PRIVATE_PORTFOLIO_READER_ENABLED")) errors.push(`${name} must not configure PRIVATE_PORTFOLIO_READER_ENABLED`);
}
equal(staging?.vars?.PARENT_OTP_PROVIDER, "speedsms", "staging Parent OTP provider");
equal(staging?.vars?.CENTER_NETWORK_AGENT_CENTER_KEY, "can-tho", "staging Center network agent Center scope");
if (Object.hasOwn(config.vars ?? {}, "CENTER_NETWORK_AGENT_CENTER_KEY")) errors.push("development must not configure CENTER_NETWORK_AGENT_CENTER_KEY");
if (Object.hasOwn(production?.vars ?? {}, "CENTER_NETWORK_AGENT_CENTER_KEY")) errors.push("production must not configure CENTER_NETWORK_AGENT_CENTER_KEY before Center Network enforcement is authorized");
equal(production?.vars?.PARENT_OTP_PROVIDER, "zalo", "production Parent OTP provider");
equal(config.keep_vars, true, "Wrangler keep_vars");
equal(production?.workers_dev, false, "production workers.dev ingress");
equal(production?.preview_urls, false, "production preview URL ingress");

const stagingD1 = binding(staging?.d1_databases, "DB");
equal(stagingD1?.database_name, "pino-core-staging", "staging DB name");
markerOr(stagingD1?.database_id, "F1P2_PROVISION_STAGING_D1", uuid, "staging DB identity");

const stagingMedia = binding(staging?.r2_buckets, "MEDIA");
const stagingStaffDocuments = binding(staging?.r2_buckets, "STAFF_DOCUMENTS");
const stagingMemberMedia = binding(staging?.r2_buckets, "MEMBER_MEDIA");
equal(stagingMedia?.bucket_name, "pino-media-staging", "staging MEDIA bucket");
equal(stagingStaffDocuments?.bucket_name, "pino-staff-documents-staging", "staging STAFF_DOCUMENTS bucket");
equal(stagingMemberMedia?.bucket_name, "pino-member-media-staging", "staging MEMBER_MEDIA bucket");
equal(staging?.vars?.MEMBER_MEDIA_BUCKET_IDENTITY, stagingMemberMedia?.bucket_name, "staging MEMBER_MEDIA identity");
equal(staging?.vars?.ZALO_PARENT_OTP_TEMPLATE_ID, "627390", "approved Zalo OTP template");
markerOr(staging?.vars?.ZALO_APP_ID, "F1P2_CONFIGURE_ZALO_APP_ID", numeric, "staging Zalo app identity");
if (Object.hasOwn(production?.vars ?? {}, "ZALO_APP_ID")) errors.push("production ZALO_APP_ID must remain runtime-managed and must not be committed as a source var");
equal(production?.vars?.ZALO_PARENT_OTP_TEMPLATE_ID, "627390", "production approved Zalo OTP template");

const requiredSecrets = staging?.secrets?.required;
const stagingSecrets=["ZALO_APP_SECRET","ZALO_TOKEN_ENCRYPTION_KEY","SPEEDSMS_ACCESS_TOKEN","PARENT_PIN_PEPPER","STAFF_PIN_PEPPER","STAFF_PASSWORD_PEPPER","PINO_BOOTSTRAP_FOUNDER_EMAIL","PINO_BOOTSTRAP_FOUNDER_PASSWORD","STAFF_REGISTRATION_PII_KEY","PRACTICE_PUBLICATION_HMAC_KEY_V1","CENTER_NETWORK_AGENT_TOKEN"];
equal(JSON.stringify(requiredSecrets), JSON.stringify(stagingSecrets), "staging required secrets");
equal(JSON.stringify(production?.secrets?.required), JSON.stringify(["PARENT_PIN_PEPPER","STAFF_PIN_PEPPER","STAFF_PASSWORD_PEPPER","PINO_BOOTSTRAP_FOUNDER_EMAIL","PINO_BOOTSTRAP_FOUNDER_PASSWORD","STAFF_REGISTRATION_PII_KEY","PRACTICE_PUBLICATION_HMAC_KEY_V1"]), "production required secrets");
for (const environment of [config, staging, production]) {
  for (const secret of ["ZALO_APP_SECRET", "ZALO_TOKEN_ENCRYPTION_KEY"]) {
    if (Object.hasOwn(environment?.vars ?? {}, secret)) errors.push(`${secret} must not be a plaintext var`);
  }
}
for (const environment of [config, staging, production]) {
  if (Object.hasOwn(environment?.vars ?? {}, "PRACTICE_PUBLICATION_HMAC_KEY_V1")) errors.push("PRACTICE_PUBLICATION_HMAC_KEY_V1 must not be a plaintext var");
  if (Object.hasOwn(environment?.vars ?? {}, "PARENT_PIN_PEPPER")) errors.push("PARENT_PIN_PEPPER must not be a plaintext var");
  if (Object.hasOwn(environment?.vars ?? {}, "STAFF_PIN_PEPPER")) errors.push("STAFF_PIN_PEPPER must not be a plaintext var");
  if (Object.hasOwn(environment?.vars ?? {}, "STAFF_PASSWORD_PEPPER")) errors.push("STAFF_PASSWORD_PEPPER must not be a plaintext var");
  if (Object.hasOwn(environment?.vars ?? {}, "PINO_BOOTSTRAP_FOUNDER_EMAIL")) errors.push("PINO_BOOTSTRAP_FOUNDER_EMAIL must not be a plaintext var");
  if (Object.hasOwn(environment?.vars ?? {}, "PINO_BOOTSTRAP_FOUNDER_PASSWORD")) errors.push("PINO_BOOTSTRAP_FOUNDER_PASSWORD must not be a plaintext var");
  if (Object.hasOwn(environment?.vars ?? {}, "STAFF_REGISTRATION_PII_KEY")) errors.push("STAFF_REGISTRATION_PII_KEY must not be a plaintext var");
  if (Object.hasOwn(environment?.vars ?? {}, "CENTER_NETWORK_AGENT_TOKEN")) errors.push("CENTER_NETWORK_AGENT_TOKEN must not be a plaintext var");
  if (Object.hasOwn(environment?.vars ?? {}, "PRIVATE_PORTFOLIO_READER_SERVICE_KEY")) errors.push("PRIVATE_PORTFOLIO_READER_SERVICE_KEY must not be a plaintext var");
}
for (const environment of [config, staging, production]) {
  if (Object.hasOwn(environment?.vars ?? {}, "SPEEDSMS_ACCESS_TOKEN")) errors.push("SPEEDSMS_ACCESS_TOKEN must not be a plaintext var");
}
if ((production?.secrets?.required ?? []).includes("SPEEDSMS_ACCESS_TOKEN")) errors.push("production must not require SPEEDSMS_ACCESS_TOKEN");
for (const name of ["MEMBER_MEDIA_BUCKET_IDENTITY", "PARENT_OTP_PROVIDER", "ZALO_APP_ID", "ZALO_PARENT_OTP_TEMPLATE_ID"]) {
  if (Object.hasOwn(config.vars ?? {}, name)) errors.push(`development must not require ${name}`);
}
if (bindingOptional(config.r2_buckets, "MEMBER_MEDIA")) errors.push("development MEMBER_MEDIA must remain optional/unconfigured");

const stagingBucketNames = staging?.r2_buckets?.map((item) => item.bucket_name) ?? [];
for (const item of production?.r2_buckets ?? []) {
  if (stagingBucketNames.includes(item.bucket_name)) errors.push(`staging must not share production bucket ${item.bucket_name}`);
}

if (process.argv.includes("--require-staging-materialized")) {
  if (!uuid(stagingD1?.database_id)) errors.push("staging DB must have a materialized Cloudflare D1 UUID");
  if (!/^\d+$/.test(staging?.vars?.ZALO_APP_ID ?? "")) errors.push("staging ZALO_APP_ID must be materialized");
}

if (errors.length > 0) {
  for (const error of errors) console.error(`runtime-config: ${error}`);
  process.exitCode = 1;
} else {
  console.log("runtime-config: source contract valid");
}

function binding(items, name) {
  const matches = (items ?? []).filter((item) => item.binding === name);
  if (matches.length !== 1) errors.push(`expected exactly one ${name} binding`);
  return matches[0];
}

function bindingOptional(items, name) {
  return (items ?? []).find((item) => item.binding === name);
}

function equal(actual, expected, label) {
  if (actual !== expected) errors.push(`${label} must be ${JSON.stringify(expected)}`);
}

function markerOr(actual, marker, predicate, label) {
  if (actual !== marker && !predicate(actual)) errors.push(`${label} must be its F1P2 marker or a materialized value`);
}

function numeric(value) {
  return typeof value === "string" && /^\d+$/.test(value);
}

function uuid(value) {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
