import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const yaml=fs.readFileSync(new URL('../.github/workflows/core-production-migrations-0137-0139.yml',import.meta.url),'utf8');
test('recovery evidence must run before first production D1 migration',()=>{
 const recovery=yaml.indexOf('Verify pre-migration D1 Time Travel recovery bookmark');
 const exportStep=yaml.indexOf('wrangler d1 export');
 const restoreStep=yaml.indexOf('tr41-verify-sql-backup.py');
 const apply=yaml.indexOf('wrangler d1 migrations apply');
 assert.ok(recovery>0 && exportStep>recovery && restoreStep>exportStep && apply>restoreStep);
 assert.match(yaml,/id: recovery/);
 assert.match(yaml,/if: steps.preflight.outputs.state == 'READY'/);
});
test('unverified production backup cannot be treated as non-mutating no-op',()=>{
 assert.match(yaml,/RECOVERY_BOOKMARK/);
 assert.match(yaml,/RECOVERY_EXPORT_SHA256/);
 assert.doesNotMatch(yaml,/continue-on-error: true/);
 assert.match(yaml,/RECOVERY_PREFLIGHT_PASS/);
 assert.match(yaml,/id: recovery\s+env:\s+CLOUDFLARE_API_TOKEN:.*CLOUDFLARE_D1_PRODUCTION_WRITE_TOKEN/);
 assert.match(yaml,/CLOUDFLARE_ACCOUNT_ID:.*CF_ACCOUNT_ID/);
 assert.match(yaml,/Time Travel recovery bookmark \(pre-mutation\)/);
 assert.ok(yaml.indexOf('RECOVERY_PREFLIGHT_PASS') < yaml.indexOf('wrangler d1 migrations apply'));
});
test('migration apply remains a top-level workflow step',()=>{
 assert.match(yaml,/^      - name: Apply reviewed exact 0137-0139 wave only$/m);
 assert.doesNotMatch(yaml,/^ {8,}- name: Apply reviewed exact 0137-0139 wave only$/m);
});

test('sensitive SQL export is deleted when recovery step succeeds or fails',()=>{
 const recovery=yaml.slice(yaml.indexOf('Verify pre-migration D1 Time Travel recovery bookmark'),yaml.indexOf('Apply reviewed exact 0137-0139 wave only'));
 assert.ok(recovery.includes('trap '));
 assert.ok(recovery.includes('rm -f --'));
 assert.ok(recovery.includes(' EXIT'));
 assert.ok(recovery.indexOf('trap ') < recovery.indexOf('wrangler d1 export'));
});
test('recovery receipt uses values bound in the current shell step',()=>{
 const recovery=yaml.slice(yaml.indexOf('Verify pre-migration D1 Time Travel recovery bookmark'),yaml.indexOf('Apply reviewed exact 0137-0139 wave only'));
 assert.match(recovery,/RECOVERY_BOOKMARK="\$bookmark"/);
 assert.match(recovery,/RECOVERY_EXPORT_SHA256="\$digest"/);
 assert.ok(recovery.indexOf('RECOVERY_BOOKMARK="$bookmark"') < recovery.indexOf('RECOVERY_PREFLIGHT_PASS'));
 assert.ok(recovery.indexOf('RECOVERY_EXPORT_SHA256="$digest"') < recovery.indexOf('RECOVERY_PREFLIGHT_PASS'));
});
test('production migration must fail closed until independently retained backup is verified',()=>{
 const gate=yaml.indexOf('name: Require durable recovery backup before production mutation');
 const apply=yaml.indexOf('name: Apply reviewed exact 0137-0139 wave only');
 assert.ok(gate>0 && apply>gate,'durable backup gate must precede production mutation');
 const step=yaml.slice(gate,apply);
 assert.match(step,/if: steps\.preflight\.outputs\.state == 'READY'/);
 assert.match(step,/FAIL_CLOSED/);
 assert.match(step,/exit 1/);
 assert.doesNotMatch(step,/continue-on-error:\s*true/);
});
