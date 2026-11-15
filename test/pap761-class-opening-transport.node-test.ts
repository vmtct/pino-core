import {test} from "node:test";
import assert from "node:assert/strict";
import {dispatchClassOpening} from "../src/transport/workforce/class-opening-transport";
import {PERMISSION_REGISTRY} from "../src/modules/access-control/domain/permission-registry";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
const scope={centerId:createCanonicalId(),runningClassId:createCanonicalId(),localDate:"2026-11-14"};
void test("PAP-761/1991 TOS class view, confirm and append are separate self-scoped permissions",()=>{
  for(const [key,kind] of [["delivery.class_opening.view_self","read"],["delivery.class_opening.confirm_self","mutation"],["delivery.class_opening.append_self","mutation"]]){
    const definition=PERMISSION_REGISTRY.find(p=>p.key===key);
    assert.ok(definition);
    assert.equal(definition.surfaceApplicability,"TOS");
    assert.equal(definition.contextualPolicy,"SELF_STAFF_ONLY");
    assert.equal(definition.accessKind,kind);
  }
});
void test("PAP-761 class transport rejects wrong method and spoofed actor/scope before DB access",async()=>{
  const env={} as Env,access={} as AccessService,actor={} as AccessPrincipal;
  assert.equal(await dispatchClassOpening(env,access,actor,"GET","schedule",scope),null);
  await assert.rejects(dispatchClassOpening(env,access,actor,"DELETE","class-opening",scope),/Unsupported class opening/);
  for(const extra of [{staffId:"fake"},{openedAt:"fake"},{receiptId:"fake"},{assignmentId:"fake"}]){
    await assert.rejects(dispatchClassOpening(env,access,actor,"POST","class-opening",{...scope,...extra}),/Unexpected opening field/);
  }
  await assert.rejects(dispatchClassOpening(env,access,actor,"GET","class-opening",{...scope,localDate:"2026-02-30"}),/Invalid date/);
});
void test("PAP-761 denied principal never reaches occurrence or R2",async()=>{
  const env={} as Env,actor={} as AccessPrincipal;
  const access={validatePrincipal:()=>Promise.reject(new Error("DENIED"))} as unknown as AccessService;
  await assert.rejects(dispatchClassOpening(env,access,actor,"POST","class-opening",{...scope,photo:{mimeType:"image/jpeg",base64:"/9j/4A=="}}),/DENIED/);
});
