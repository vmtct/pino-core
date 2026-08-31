import { getPlatformProxy } from "wrangler";
import { createRequestContext } from "../src/app/request-context";
import { FounderWishBannerService } from "../src/modules/wish/application/founder-wish-banner-service";
import { parseCanonicalId } from "../src/platform/ids/canonical-id";

type Env = { DB: D1Database };
type Row = {
  id: string;
  banner_key: string;
  family_key: string;
  rules_version: string;
  status: string;
  starts_at: string;
  ends_at: string;
  created_at: string;
  updated_at: string;
  release_phase_id: string | null;
  version: number;
  definition_hash: string | null;
  rule_status: string;
  bearer_key: string;
  bearer_metadata: string;
  set_key: string;
  set_metadata: string;
  draw_count: number;
  lifecycle_count: number;
  lifecycle_actions: string | null;
};
type Lifecycle = {
  action: string;
  expected_version: number;
  definition_hash: string;
};
type Audit = { total: number };
const ID = "01a050fb-0dab-7dfd-9491-e5723aaffff3",
  KEY = "wish-economy-control-e2e-20260830-1121";
const RULE = "pinoria-wish-economy-e2e-20260830-1121",
  HASH = "214b58254ef5f6b026c9812120df70ced12de64548734e49d9b84d8072ad47f8";
const BEARER = "e2e-bearer-mtefpbee",
  SET = "e2e-set-mtefpbee";
const platform = await getPlatformProxy<Env>({
  configPath: "ops/wrangler.pinoria-wish-release-phase-staging.jsonc",
  remoteBindings: true,
  persist: false,
  envFiles: [],
});
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
function source(value: string) {
  const parsed: unknown = JSON.parse(value);
  if (!parsed || typeof parsed !== "object" || !("source" in parsed))
    return null;
  return typeof parsed.source === "string" ? parsed.source : null;
}
function target(db: D1Database) {
  return db
    .prepare(
      `SELECT b.id,b.banner_key,b.family_key,b.rules_version,b.status,b.starts_at,b.ends_at,
  b.created_at,b.updated_at,b.release_phase_id,b.version,b.definition_hash,r.status rule_status,be.bearer_key,
  be.metadata_json bearer_metadata,s.set_key,s.metadata_json set_metadata,(SELECT COUNT(*) FROM pinoria_wish_draws d WHERE d.banner_id=b.id) draw_count,
  (SELECT COUNT(*) FROM pinoria_wish_banner_lifecycle_events e WHERE e.banner_id=b.id) lifecycle_count,
  (SELECT GROUP_CONCAT(action,',') FROM (SELECT action FROM pinoria_wish_banner_lifecycle_events e WHERE e.banner_id=b.id ORDER BY created_at)) lifecycle_actions
  FROM pinoria_wish_banners b JOIN pinoria_wish_rule_versions r ON r.rules_key=b.rules_version JOIN pinoria_wish_bearers be ON be.id=b.bearer_id
  JOIN pinoria_wearable_sets s ON s.id=b.signature_set_id WHERE b.id=?`,
    )
    .bind(ID)
    .first<Row>();
}
function provenance(row: Row) {
  assert(
    row.banner_key === KEY && row.family_key === "LIMITED_WARDROBE",
    "TARGET_BANNER_IDENTITY_DRIFT",
  );
  assert(
    row.rules_version === RULE &&
      row.rule_status === "PUBLISHED" &&
      row.definition_hash === HASH,
    "TARGET_RULE_DRIFT",
  );
  assert(row.release_phase_id === null, "TARGET_RELEASE_PHASE_DRIFT");
  assert(
    row.starts_at === "2026-08-30T04:38:44.2720255Z" &&
      row.ends_at === "2026-09-06T04:43:44.2720255Z",
    "TARGET_WINDOW_DRIFT",
  );
  assert(
    row.created_at === "2026-08-30T04:43:45.451Z" && row.draw_count === 3,
    "TARGET_EVIDENCE_DRIFT",
  );
  assert(
    row.bearer_key === BEARER &&
      source(row.bearer_metadata) === "zero-seed-e2e",
    "TARGET_BEARER_NOT_SYNTHETIC",
  );
  assert(
    row.set_key === SET && source(row.set_metadata) === "zero-seed-e2e",
    "TARGET_SET_NOT_SYNTHETIC",
  );
}
try {
  const db = platform.env.DB,
    row = await target(db);
  assert(row, "TARGET_BANNER_MISSING");
  provenance(row);
  let alreadyRetired = false;
  if (row.status === "ACTIVE") {
    assert(
      row.version === 3 && row.updated_at === "2026-08-30T04:43:46.360Z",
      "TARGET_ACTIVE_VERSION_DRIFT",
    );
    assert(
      row.lifecycle_count === 2 &&
        row.lifecycle_actions === "SCHEDULE,ACTIVATE",
      "TARGET_ACTIVE_LIFECYCLE_DRIFT",
    );
    const retired = await new FounderWishBannerService(db).retire(
      createRequestContext("staging"),
      parseCanonicalId<"pinoria_wish_banner">(row.id),
      row.version,
    );
    assert(
      retired.status === "RETIRED" && retired.version === 4,
      "RETIRE_SERVICE_DID_NOT_RETIRE",
    );
  } else {
    assert(
      row.status === "RETIRED" && row.version === 4,
      "TARGET_LIFECYCLE_DRIFT",
    );
    alreadyRetired = true;
  }
  const finalRow = await target(db);
  assert(finalRow, "TARGET_BANNER_MISSING_AFTER_RETIRE");
  provenance(finalRow);
  assert(
    finalRow.status === "RETIRED" && finalRow.version === 4,
    "TARGET_FINAL_STATE_DRIFT",
  );
  assert(
    finalRow.lifecycle_count === 3 &&
      finalRow.lifecycle_actions === "SCHEDULE,ACTIVATE,RETIRE",
    "RETIRE_LIFECYCLE_COUNT_DRIFT",
  );
  const lifecycle = await db
    .prepare(
      `SELECT action,expected_version,definition_hash FROM pinoria_wish_banner_lifecycle_events
    WHERE banner_id=? ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(finalRow.id)
    .first<Lifecycle>();
  assert(
    lifecycle?.action === "RETIRE" &&
      lifecycle.expected_version === 3 &&
      lifecycle.definition_hash === HASH,
    "RETIRE_LIFECYCLE_AUDIT_DRIFT",
  );
  const audit = await db
    .prepare(
      `SELECT COUNT(*) total FROM audit_events WHERE subject_type='pinoria_wish_banner'
    AND subject_id=? AND action='PINORIA_WISH_BANNER_RETIRED' AND outcome='succeeded'`,
    )
    .bind(finalRow.id)
    .first<Audit>();
  assert(audit?.total === 1, "RETIRE_AUDIT_EVENT_DRIFT");
  console.log(
    JSON.stringify({
      status: "PASS",
      alreadyRetired,
      bannerId: finalRow.id,
      bannerKey: finalRow.banner_key,
      from: "ACTIVE",
      to: "RETIRED",
      version: finalRow.version,
      rule: finalRow.rules_version,
      bearer: finalRow.bearer_key,
      set: finalRow.set_key,
      drawCount: finalRow.draw_count,
      lifecycle,
      auditCount: audit.total,
    }),
  );
} finally {
  await platform.dispose();
}
