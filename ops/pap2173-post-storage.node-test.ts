/** PAP-2173: stub R2 adapter only, no live bucket operations. */
import {test} from "node:test";
import assert from "node:assert/strict";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {verifyPostImage} from "../src/modules/piner-post/application/post-image-integrity";
import {R2PostAttachmentStorage} from "../src/modules/piner-post/infrastructure/r2/r2-post-attachment-storage";
const png=Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII=","base64")).buffer;
function setup(){
 let bytes:ArrayBuffer|null=null,version="v1",etag="e1",puts=0;
 let recorded:R2PutOptions|undefined,objectKey="";
 const bucket={
  put(key:string,body:ArrayBuffer,opts:R2PutOptions){
    objectKey=key;recorded=opts;puts++;
    if(bytes)return Promise.resolve(null);bytes=body.slice(0);return Promise.resolve({etag,version});
  },
  get(key:string){
    if(!bytes||key!==objectKey)return Promise.resolve(null);
    const data=bytes.slice(0);
    return Promise.resolve({size:data.byteLength,httpMetadata:{contentType:"image/png"},etag,version,body:new ReadableStream<Uint8Array>({start(c){c.enqueue(new Uint8Array(data));c.close();}})});
  },
 } as unknown as R2Bucket;
 return {storage:new R2PostAttachmentStorage(bucket),id:createCanonicalId(),get puts(){return puts;},get recorded(){return recorded;},get objectKey(){return objectKey;},mutate(){if(bytes){const view=new Uint8Array(bytes);view[35]=view[35]!^1;}},changeVersion(){version="v2";etag="e2";}};
}
void test("immutable conditional write, verified pin and idempotent exact replay",async()=>{
 const x=setup(),expected=await verifyPostImage(png,"image/png");
 const pin=await x.storage.putReserved(x.id,expected,png);
 assert.deepEqual(pin,{etag:"e1",version:"v1"});
 assert.equal(x.objectKey,"piner/posts/"+x.id);
 assert.deepEqual(x.recorded?.onlyIf,{etagDoesNotMatch:"*"});
 assert.equal(x.recorded?.sha256,expected.checksumSha256);
 assert.deepEqual(x.recorded?.httpMetadata,{contentType:"image/png",cacheControl:"private, no-store"});
 assert.deepEqual(await x.storage.putReserved(x.id,expected,png),pin);
 assert.equal(x.puts,2);
 assert.deepEqual(new Uint8Array(await x.storage.readPinned(x.id,expected,pin)),new Uint8Array(png));
});
void test("no put on mismatch or invalid key; corrupt existing bytes fail closed",async()=>{
 const x=setup(),expected=await verifyPostImage(png,"image/png");
 await assert.rejects(x.storage.putReserved("other/path",expected,png));await assert.rejects(x.storage.putReserved(x.id,{...expected,checksumSha256:"0".repeat(64)},png));assert.equal(x.puts,0);
 const pin=await x.storage.putReserved(x.id,expected,png);x.mutate();
 await assert.rejects(x.storage.putReserved(x.id,expected,png));await assert.rejects(x.storage.readPinned(x.id,expected,pin));
});
void test("read requires exact stored version and etag even when bytes match",async()=>{
 const x=setup(),expected=await verifyPostImage(png,"image/png"),pin=await x.storage.putReserved(x.id,expected,png);
 x.changeVersion();await assert.rejects(x.storage.readPinned(x.id,expected,pin));
});
