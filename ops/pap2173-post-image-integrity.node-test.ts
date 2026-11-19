/** PAP-2173: isolated integrity regressions, no live storage. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { verifyPostImage, verifyStoredPostImage, POST_MEDIA_MAX_BYTES } from "../src/modules/piner-post/application/post-image-integrity";
const jpeg = Uint8Array.of(255,216,255,224,0,2,255,217).buffer;
const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII=","base64")).buffer;
const webp = Uint8Array.of(82,73,70,70,12,0,0,0,87,69,66,80,86,80,56,76,0,0,0,0).buffer;
function storage(bytes: ArrayBuffer, mimeType="image/png", size=bytes.byteLength) {
  return {body:new ReadableStream<Uint8Array>({start(controller){controller.enqueue(new Uint8Array(bytes));controller.close();}}),byteSize:size,mimeType,etag:"etag",version:"version"};
}
void test("allowed envelope and exact SHA256",async()=>{
  for(const [body,mime] of [[png,"image/png"],[jpeg,"image/jpeg"],[webp,"image/webp"]] as const){
    const image=await verifyPostImage(body,mime);
    assert.equal(image.mimeType,mime);
    assert.equal(image.byteSize,body.byteLength);
    assert.equal(image.checksumSha256,createHash("sha256").update(new Uint8Array(body)).digest("hex"));
  }
});
void test("reject claimed type mismatch, spoof, empty, oversize and truncated bytes",async()=>{
  await assert.rejects(verifyPostImage(png,"image/jpeg"));
  await assert.rejects(verifyPostImage(new TextEncoder().encode("<svg/>").buffer,"image/png"));
  await assert.rejects(verifyPostImage(new ArrayBuffer(0),"image/jpeg"));
  await assert.rejects(verifyPostImage(new ArrayBuffer(POST_MEDIA_MAX_BYTES+1),"image/png"));
  await assert.rejects(verifyPostImage(png.slice(0,-2),"image/png"));
});
void test("protected readback matches only exact bytes",async()=>{
  const expected=await verifyPostImage(png,"image/png");
  assert.deepEqual(new Uint8Array(await verifyStoredPostImage(storage(png),expected)),new Uint8Array(png));
  const corrupted=new Uint8Array(png.slice(0));corrupted[35]=corrupted[35]! ^ 1;
  await assert.rejects(verifyStoredPostImage(storage(corrupted.buffer),expected));
  await assert.rejects(verifyStoredPostImage(storage(png,"image/jpeg"),expected));
  await assert.rejects(verifyStoredPostImage(storage(png,"image/png",0),expected));
  await assert.rejects(verifyStoredPostImage(null,expected));
});
void test("lying metadata cannot cause unbounded read or truncated accept",async()=>{
  const expected=await verifyPostImage(png,"image/png");
  await assert.rejects(verifyStoredPostImage(storage(new ArrayBuffer(png.byteLength+1),"image/png",png.byteLength),expected));
  await assert.rejects(verifyStoredPostImage(storage(png.slice(0,-1),"image/png",png.byteLength),expected));
});
