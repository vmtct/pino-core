import assert from "node:assert/strict";
import { test } from "node:test";
import { cameraPhotoSha256, validateCameraPhoto, WorkforcePhotoSoftGateService } from "../src/modules/workforce/application/timekeeping-photo-softgate-service";

const key="0123456789abcdef0123456789abcdef";
function jpeg(size=256):ArrayBuffer {
  const b=new Uint8Array(size);
  b.set([255,216,255,224],0);b.set([255,217],size-2);
  return b.buffer;
}
function webp(size=256):ArrayBuffer {
  const b=new Uint8Array(size);
  b.set([82,73,70,70],0);b.set([87,69,66,80],8);
  return b.buffer;
}
void test("PAP-1430 accepts bounded JPEG photo signatures",()=>{
  assert.doesNotThrow(()=>validateCameraPhoto(jpeg(),"image/jpeg",key));
});
void test("PAP-1430 accepts valid WebP only when mime matches",()=>{
  assert.doesNotThrow(()=>validateCameraPhoto(webp(),"image/webp",key));
  assert.throws(()=>validateCameraPhoto(webp(),"image/jpeg",key));
});
void test("PAP-1430 rejects malformed JPEG and type spoofing",()=>{
  const bytes=new Uint8Array(jpeg());bytes[bytes.length-1]=0;
  assert.throws(()=>validateCameraPhoto(bytes.buffer,"image/jpeg",key));
  assert.throws(()=>validateCameraPhoto(jpeg(),"image/png",key));
});
void test("PAP-1430 rejects oversized and undersized photos",()=>{
  assert.throws(()=>validateCameraPhoto(jpeg(127),"image/jpeg",key));
  assert.throws(()=>validateCameraPhoto(jpeg(350*1024+1),"image/jpeg",key));
});
void test("PAP-1430 requires bounded client idempotency key",()=>{
  assert.throws(()=>validateCameraPhoto(jpeg(),"image/jpeg","short"));
  assert.throws(()=>validateCameraPhoto(jpeg(),"image/jpeg","!".repeat(32)));
});
void test("PAP-1430 SHA-256 is repeatable and binds different image bytes",async()=>{
  const a=jpeg();const b=jpeg();new Uint8Array(b)[100]=3;
  assert.equal((await cameraPhotoSha256(a)).length,64);
  assert.equal(await cameraPhotoSha256(a),await cameraPhotoSha256(a));
  assert.notEqual(await cameraPhotoSha256(a),await cameraPhotoSha256(b));
});

void test("PAP-1430 rejects unowned session before any R2 photo write",async()=>{
  const staffId="018d9d32-1111-7111-8111-111111111111";
  const sessionId="018d9d32-2222-7222-8222-222222222222";
  const reads:string[][]=[];
  const fakeDb={
    prepare:()=>({bind:(...args:string[])=>({
      first:()=>{reads.push(args);return Promise.resolve(null);},
    })}),
  };
  let puts=0;
  const fakeR2={put:()=>{puts++;return Promise.resolve(null);}};
  const svc=new WorkforcePhotoSoftGateService(
    fakeDb as never,fakeR2 as never,{} as never,
  );
  await assert.rejects(svc.uploadSelf({} as never,{staffMemberId:staffId} as never,{
    sessionId:sessionId as never,mimeType:"image/jpeg",bytes:jpeg(),clientUploadKey:key,
  }), (error:unknown)=>Boolean(error&&typeof error==="object"&&"httpStatus" in error&&error.httpStatus===403));
  assert.deepEqual(reads,[[sessionId,staffId]]);
  assert.equal(puts,0);
});
void test("PAP-1430 missing-evidence status also requires owned session",async()=>{
  const fakeDb={prepare:()=>({bind:()=>({first:()=>Promise.resolve(null)})})};
  const svc=new WorkforcePhotoSoftGateService(fakeDb as never,{} as never,{} as never);
  await assert.rejects(svc.evidenceStateSelf(
    {staffMemberId:"018d9d32-1111-7111-8111-111111111111"} as never,
    "018d9d32-2222-7222-8222-222222222222" as never,
  ));
});
