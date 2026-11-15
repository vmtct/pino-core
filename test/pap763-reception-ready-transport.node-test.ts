import {test} from "node:test";
import assert from "node:assert/strict";
import {decodeReceptionPhoto,dispatchReceptionReady} from "../src/transport/workforce/reception-ready-transport";
import {PERMISSION_REGISTRY} from "../src/modules/access-control/domain/permission-registry";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";

void test("PAP-763 dedicated READY read and mutation permission definitions",()=>{
  for(const [key,kind] of [["workforce.reception.ready.view_self","read"],["workforce.reception.ready.confirm_self","mutation"]]){
    const definition=PERMISSION_REGISTRY.find(p=>p.key===key);
    assert.ok(definition);
    assert.equal(definition.key,key);
    assert.ok(JSON.stringify(definition).includes(kind!));
    assert.ok(JSON.stringify(definition).includes("SELF_STAFF_ONLY"));
  }
});
void test("PAP-763 photo parser accepts bounded base64 and rejects caller metadata",()=>{
  assert.deepEqual(decodeReceptionPhoto({mimeType:"image/jpeg",base64:"/9j/4A=="}).bytes,Uint8Array.of(255,216,255,224));
  for(const input of [null,{mimeType:"image/jpeg",base64:"%%%"},{mimeType:"text/html",base64:"AAAA"},
    {mimeType:"image/png",base64:"AAAA",objectKey:"forged"},{mimeType:"image/jpeg",base64:"A".repeat(2796208)}]){
    assert.throws(()=>decodeReceptionPhoto(input),/photo|MIME/i);
  }
});
void test("PAP-763 narrow route and spoofed authority fields fail before DB access",async()=>{
  const env={} as Env,access={} as AccessService,principal={} as AccessPrincipal;
  const shifts={listOwnAssignments:()=>{throw new Error("unexpected schedule read");}};
  const input={centerId:createCanonicalId(),shiftTemplateId:createCanonicalId(),workDate:"2026-11-14"};
  assert.equal(await dispatchReceptionReady(env,access,principal,shifts,"GET","timekeeping/history",input),null);
  await assert.rejects(dispatchReceptionReady(env,access,principal,shifts,"DELETE","reception/ready",input),/Unsupported READY/);
  for(const extra of [{staffId:"fake"},{assignmentId:"fake"},{confirmedAt:"fake"},{receiptId:"fake"}]){
    await assert.rejects(dispatchReceptionReady(env,access,principal,shifts,"POST","reception/ready",{...input,...extra}),/Unexpected READY/);
  }
});
