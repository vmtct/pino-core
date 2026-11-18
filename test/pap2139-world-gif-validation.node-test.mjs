import {Buffer} from "node:buffer";
import assert from "node:assert/strict";
import {test} from "node:test";
import {isWorldGif} from "../src/modules/pinoria/application/world-gif-validation.ts";
const gif=Buffer.from("47494638396102000200800000ff00000000ff21ff0b4e45545343415045322e30030100000021f904000a0000002c000000000200020000020284510021f904000a0000002c00000000020002000002028c51003b","hex");
test("PAP-2139 accepts structurally complete animated GIF, including looping extension",()=>assert.equal(isWorldGif(gif),true));
test("PAP-2139 rejects signature-only GIF, trailing payload, PNG and every truncated prefix",()=>{
 assert.equal(isWorldGif(Buffer.from("GIF89a")),false);
 assert.equal(isWorldGif(Buffer.concat([gif,Buffer.from("junk")])),false);
 assert.equal(isWorldGif(Buffer.from("89504e470d0a1a0a","hex")),false);
 for(let i=0;i<gif.length;i++)assert.equal(isWorldGif(gif.subarray(0,i)),false,"prefix "+i);
});
test("PAP-2139 rejects oversized/zero dimensions and out-of-bounds frames",()=>{
 const mutate=(offset,value)=>{const b=Buffer.from(gif);b.writeUInt16LE(value,offset);return b};
 assert.equal(isWorldGif(mutate(6,8193)),false);
 assert.equal(isWorldGif(mutate(8,0)),false);
 const image=gif.indexOf(0x2c);
 assert.equal(isWorldGif(mutate(image+1,2)),false);
 assert.equal(isWorldGif(mutate(image+5,3)),false);
 assert.equal(isWorldGif(Buffer.alloc(8*1024*1024+1)),false);
});
test("PAP-2139 rejects invalid color table, data blocks and missing image",()=>{
 const malformed=Buffer.from(gif);malformed[10]=0x87;assert.equal(isWorldGif(malformed),false);
 const image=gif.indexOf(0x2c),bad=Buffer.from(gif);bad[image+10]=0;assert.equal(isWorldGif(bad),false);
 assert.equal(isWorldGif(Buffer.concat([gif.subarray(0,19),Buffer.from([0x3b])])),false);
});

import {uploadHoWorldMedia} from "../src/modules/pinoria/application/world-ho-media.ts";
function fakeR2(){
 const rows=new Map();let failPayload=false;
 const bucket={async head(key){return rows.get(key)??null},async put(key,body,options){
  if(rows.has(key)&&options.onlyIf?.etagDoesNotMatch==="*")return null;
  if(failPayload&&!key.endsWith(".receipt")){failPayload=false;throw Error("interrupted payload")}
  const value={key,size:body.byteLength,uploaded:new Date("2026-11-18T04:55:00Z"),httpEtag:"\"qa\"",httpMetadata:options.httpMetadata,customMetadata:options.customMetadata};rows.set(key,value);return value;
 }};
 return {bucket,rows,interrupt(){failPayload=true}};
}
const gifBody={bytes:Uint8Array.from(gif).buffer,mimeType:"image/gif",fileName:"motion.gif"};
const pngBody={bytes:Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=","base64")).buffer,mimeType:"image/png",fileName:"base.png"};
test("PAP-2139 mocked conditional R2: concurrent cross-format key admits exactly one payload",async()=>{
 const {bucket,rows}=fakeR2();const results=await Promise.allSettled([uploadHoWorldMedia(bucket,"founder",gifBody,"shared-key"),uploadHoWorldMedia(bucket,"founder",pngBody,"shared-key")]);
 assert.equal(results.filter(x=>x.status==="fulfilled").length,1);
 assert.equal(results.find(x=>x.status==="rejected").reason.httpStatus,409);
 assert.equal(rows.size,2);
 const winning=results.find(x=>x.status==="fulfilled").value;
 const body=winning.mediaType==="GIF"?gifBody:pngBody;
 assert.deepEqual(await uploadHoWorldMedia(bucket,"founder",body,"shared-key"),winning);
 assert.equal(rows.size,2);
});
test("PAP-2139 mocked conditional R2: interrupted payload can only resume exact receipt",async()=>{
 const {bucket,rows,interrupt}=fakeR2();interrupt();
 await assert.rejects(()=>uploadHoWorldMedia(bucket,"founder",gifBody,"retry-key"),/interrupted payload/);
 assert.equal(rows.size,1);
 await assert.rejects(()=>uploadHoWorldMedia(bucket,"founder",pngBody,"retry-key"),e=>e.httpStatus===409);
 assert.equal(rows.size,1);
 const result=await uploadHoWorldMedia(bucket,"founder",gifBody,"retry-key");
 assert.equal(result.mediaType,"GIF");assert.equal(rows.size,2);
 await assert.rejects(()=>uploadHoWorldMedia(bucket,"other-founder",gifBody,"retry-key"),e=>e.httpStatus===409);
});
