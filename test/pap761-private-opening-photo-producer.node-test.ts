import { test } from "node:test";
import assert from "node:assert/strict";
import { putAdmittedOpeningPhoto } from "../src/modules/delivery/application/private-opening-photo-producer";
import { createCanonicalId } from "../src/platform/ids/canonical-id";

const scope = {centerId:createCanonicalId(),openingReceiptId:createCanonicalId(),
  staffId:createCanonicalId(),photoReceiptId:createCanonicalId(),privateAssetId:createCanonicalId()};
const upload = {mimeType:"image/jpeg" as const,bytes:Uint8Array.of(255,216,255,224)};
const clock = () => new Date("2026-11-14T13:00:00.000Z");
function fixture(drift=false) {
  let object: unknown = null;
  let puts=0;
  const bucket={
    put: async (key:string,bytes:Uint8Array,options:R2PutOptions) => {
      puts++;
      assert.equal(key,"delivery/opening-evidence/"+scope.centerId+"/"+scope.openingReceiptId+"/"+scope.privateAssetId);
      assert.deepEqual(options.onlyIf,{etagDoesNotMatch:"*"});
      assert.deepEqual(options.sha256,await crypto.subtle.digest("SHA-256",Uint8Array.from(bytes)));
      if(object) return null;
      object={size:bytes.length,etag:"etag",version:"version",httpMetadata:options.httpMetadata,
        customMetadata:options.customMetadata};
      return object;
    },
    head: () => Promise.resolve(drift ? null : object),
  } as unknown as Pick<R2Bucket,"put"|"head">;
  return {bucket,puts:()=>puts};
}
void test("PAP-761 private producer binds bytes, checksum, server scope and readback",async()=>{
  const {bucket,puts}=fixture();
  const result=await putAdmittedOpeningPhoto(scope,upload,bucket,"private",clock);
  assert.ok(result);
  assert.equal(result.receipt.firstOpeningReceiptId,scope.openingReceiptId);
  assert.equal(result.receipt.submittedAt,clock().toISOString());
  assert.equal(result.receipt.privateAssetId,scope.privateAssetId);
  assert.equal(result.byteSize,4);
  assert.match(result.checksumSha256,/^[0-9a-f]{64}$/);
  assert.ok(Object.isFrozen(result));
  assert.equal(puts(),1);
  assert.equal(await putAdmittedOpeningPhoto(scope,upload,bucket,"private",clock),null);
  assert.equal(puts(),2);
});
void test("PAP-761 invalid scope, missing binding, mismatched MIME and oversized bytes never write",async()=>{
  const {bucket,puts}=fixture();
  for(const item of [{...upload,mimeType:"image/png" as const},{...upload,bytes:new Uint8Array(0)},
    {...upload,bytes:new Uint8Array(2*1024*1024+1)}]){
    assert.equal(await putAdmittedOpeningPhoto(scope,item,bucket,"private",clock),null);
  }
  assert.equal(await putAdmittedOpeningPhoto({...scope,staffId:"untrusted"},upload,bucket,"private",clock),null);
  assert.equal(await putAdmittedOpeningPhoto(scope,upload,null,"private",clock),null);
  assert.equal(await putAdmittedOpeningPhoto(scope,upload,bucket,null,clock),null);
  assert.equal(puts(),0);
});
void test("PAP-761 failed HEAD readback cannot confirm receipt",async()=>{
  const {bucket,puts}=fixture(true);
  assert.equal(await putAdmittedOpeningPhoto(scope,upload,bucket,"private",clock),null);
  assert.equal(puts(),1);
});
