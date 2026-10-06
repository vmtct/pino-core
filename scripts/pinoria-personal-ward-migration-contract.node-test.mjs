import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const sql=readFileSync(new URL("../migrations/0103_pinoria_personal_ward_v1.sql",import.meta.url),"utf8");

test("historical Personal Ward backfills precede active runtime insert guards",()=>{
  const variantBackfill=sql.indexOf("INSERT OR IGNORE INTO pinoria_self_ward_variant_ownership");
  const variantGuard=sql.indexOf("CREATE TRIGGER pinoria_self_ward_variant_insert_guard");
  const relicBackfill=sql.indexOf("INSERT OR IGNORE INTO pinoria_self_relic_ownership");
  const relicGuard=sql.indexOf("CREATE TRIGGER pinoria_self_relic_insert_guard");
  assert.ok(variantBackfill>=0&&variantGuard>variantBackfill,"variant active guard must follow historical backfill");
  assert.ok(relicBackfill>=0&&relicGuard>relicBackfill,"relic active guard must follow historical backfill");
});

test("Personal Ward migration reconciles F3 and transactional race guards",()=>{
  assert.match(sql,/pinoria_self_ward_variant_revoke_equipped_guard/);
  assert.match(sql,/pinoria_self_relic_revoke_equipped_guard/);
  assert.match(sql,/pinoria_personal_ward_setup_receipt_guard/);
  assert.match(sql,/pinoria_personal_ward_variant_state_receipt_guard/);
  assert.match(sql,/DROP TRIGGER IF EXISTS pinoria_ward_session_insert_candidate_guard/);
  assert.match(sql,/DROP TRIGGER IF EXISTS pinoria_ward_session_update_guard/);
  assert.match(sql,/pinoria_learner_active_ward_variant_projection/);
});
