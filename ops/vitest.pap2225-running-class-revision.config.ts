/** PAP-2225: isolated, unnumbered candidate schema rehearsal only. */
import path from "node:path";
import {readFile} from "node:fs/promises";
import {cloudflareTest,readD1Migrations} from "@cloudflare/vitest-pool-workers";
import {defineConfig} from "vitest/config";
export default defineConfig(async()=>{
 const migrations=await readD1Migrations(path.join(import.meta.dirname,"../migrations"));
 const draft=await readFile(path.join(import.meta.dirname,"../docs/features/approved/running-class-revision-migration-draft.sql"),"utf8");
 const queries=draft.split(/(?=^CREATE |^INSERT )/m).map(s=>s.trim()).filter(s=>/^(CREATE|INSERT) /.test(s));
 if(queries.length!==8)throw Error("Unexpected revision draft statement count");
 return {plugins:[cloudflareTest({wrangler:{configPath:"./wrangler.jsonc"},miniflare:{bindings:{TEST_MIGRATIONS:[...migrations,{name:"pap2225-unnumbered-local-rehearsal.sql",queries}],MEMBER_MEDIA_BUCKET_IDENTITY:"pino-member-media-test",STAFF_REGISTRATION_PII_KEY:"test-registration-pii-key-that-is-at-least-thirty-two-characters"},r2Buckets:["MEMBER_MEDIA"]}})],test:{include:["test/delivery-calendar-occurrence-session.test.ts","test/session-capacity-snapshot.test.ts","test/catalog-delivery-foundation.test.ts","test/bo-learner-delivery-control-plane.test.ts","test/pap1042-running-class-create-replay.test.ts","test/session-free-classroom-booking-request.test.ts","test/session-free-classroom-roster-inclusion.test.ts","test/session-free-classroom-today.test.ts","test/subscription-projected-completion.test.ts","test/workforce-operational-space-target-resolver.test.ts","test/workforce-staff-duty-f1.test.ts","test/workforce-staff-duty-f4-manager.test.ts","test/workforce-staff-duty-f5-dogfood.test.ts","test/workforce-staff-duty-space-board.test.ts","test/workforce-staff-duty-space-instance.test.ts","test/workforce-staff-duty.test.ts"],setupFiles:["./test/setup.ts"]}};
});
