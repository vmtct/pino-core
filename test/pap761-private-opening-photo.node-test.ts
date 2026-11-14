import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyPrivateOpeningPhoto, type OpeningPhotoStorageRecord } from
  "../src/modules/delivery/application/private-opening-photo";

const scope = {centerId:"ctr", openingReceiptId:"open_1",staffId:"staff_1"};
const row: OpeningPhotoStorageRecord = {
  receipt:{kind:"OPENING_PHOTO_CONFIRMED",source:"PRIVATE_MEDIA_REPOSITORY",
    receiptId:"photo_1",firstOpeningReceiptId:"open_1",centerId:"ctr",
    submittedByStaffId:"staff_1",privateAssetId:"asset_1",submittedAt:"2026-11-14T10:00:00Z"},
  bucketIdentity:"private",objectKey:"delivery/opening-evidence/ctr/open_1/asset_1",
  mimeType:"image/jpeg",byteSize:512,etag:"etag1",version:"v1",checksumSha256:"a".repeat(64),
};
const object = {size:512,etag:"etag1",version:"v1",httpMetadata:{contentType:"image/jpeg"},
  customMetadata:{source:"PAP-761/OPENING-EVIDENCE-V1",centerId:"ctr",openingReceiptId:"open_1",
    staffId:"staff_1",receiptId:"photo_1",privateAssetId:"asset_1",contentSha256:"a".repeat(64)}};
function bucket(value: unknown) {
  return {head: (key:string) => {
    assert.equal(key,row.objectKey);
    return Promise.resolve(value);
  }} as unknown as Pick<R2Bucket,"head">;
}
void test("PAP-761 reads matching private object and freezes receipt",async()=>{
  const value=await verifyPrivateOpeningPhoto(row,scope,bucket(object),"private");
  assert.deepEqual(value,row.receipt);
  assert.ok(Object.isFrozen(value));
});
void test("PAP-761 rejects unbound scope, unsafe key and invalid image metadata before storage read",async()=>{
  const fail = {head:()=>{throw new Error("must not read");}} as unknown as Pick<R2Bucket,"head">;
  for(const changed of [
    {...row,bucketIdentity:"public"}, {...row,objectKey:"https://public/image.jpg"},
    {...row,mimeType:"text/html"}, {...row,byteSize:0}, {...row,checksumSha256:"bogus"},
    {...row,receipt:{...row.receipt,submittedByStaffId:"other"}},
  ]) assert.equal(await verifyPrivateOpeningPhoto(changed,scope,fail,"private"),null);
  assert.equal(await verifyPrivateOpeningPhoto(row,{...scope,centerId:"other"},fail,"private"),null);
  assert.equal(await verifyPrivateOpeningPhoto(row,{...scope,openingReceiptId:"other"},fail,"private"),null);
  assert.equal(await verifyPrivateOpeningPhoto(row,scope,null,"private"),null);
});
void test("PAP-761 rejects absent object, changed version and cross-subject metadata",async()=>{
  for(const changed of [null,{...object,version:"v2"},{...object,etag:"other"},
    {...object,size:1},{...object,httpMetadata:{contentType:"image/png"}},
    ...["centerId","openingReceiptId","staffId","receiptId","privateAssetId","contentSha256","source"].map(
      key=>({...object,customMetadata:{...object.customMetadata,[key]:"wrong"}})),
  ]) assert.equal(await verifyPrivateOpeningPhoto(row,scope,bucket(changed),"private"),null);
});
