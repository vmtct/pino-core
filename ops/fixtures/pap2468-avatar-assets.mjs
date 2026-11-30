// PAP-2468 synthetic-only, deterministic transparent QA avatar layer assets.
// Usage: node ops/fixtures/pap2468-avatar-assets.mjs <new-local-output-directory>
// No provider, database, credential, or network access.
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const side = 256;
const slots = ["HAIR", "FACE", "OUTFIT"];
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(kind, payload) {
  const tag = Buffer.from(kind);
  const len = Buffer.alloc(4), crc = Buffer.alloc(4);
  len.writeUInt32BE(payload.length);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, payload])));
  return Buffer.concat([len, tag, payload, crc]);
}
const ellipse = (x,y,cx,cy,rx,ry) => ((x-cx)/rx)**2+((y-cy)/ry)**2 <= 1;
function pixel(slot,x,y) {
  if (slot === "HAIR") {
    if (ellipse(x,y,128,75,57,45) && (y < 72 + Math.abs(x-128)*.28)) return [70,49,105,255];
    if (ellipse(x,y,86,80,16,35) || ellipse(x,y,170,80,16,35)) return [70,49,105,255];
  } else if (slot === "FACE") {
    if (ellipse(x,y,109,99,4,6)||ellipse(x,y,147,99,4,6)) return [30,55,68,255];
    if (ellipse(x,y,99,114,8,4)||ellipse(x,y,157,114,8,4)) return [245,143,158,220];
    if (ellipse(x,y,128,122,10,4) && y>=122) return [146,65,86,255];
  } else if (slot === "OUTFIT") {
    if (y>=145 && y<225 && Math.abs(x-128)<(y<168?38+(y-145)*.8:57)) {
      if (y>=207 || Math.abs(x-128)<3) return [26,104,111,255];
      return [43,171,158,255];
    }
  }
  return [0,0,0,0];
}
function layer(slot) {
  const raw=Buffer.alloc(side*(1+4*side));
  let visible=0, transparent=0;
  for(let y=0;y<side;y++) for(let x=0;x<side;x++){
    const p=pixel(slot,x,y);
    raw.set(p,y*(1+4*side)+1+4*x);
    if(p[3]===0) transparent++; else visible++;
  }
  if(!visible||!transparent)throw Error("LAYER_ALPHA_REQUIRED");
  const hdr=Buffer.alloc(13);
  hdr.writeUInt32BE(side,0);hdr.writeUInt32BE(side,4);hdr[8]=8;hdr[9]=6;
  const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",hdr),chunk("IDAT",deflateSync(raw,{level:9})),chunk("IEND",Buffer.alloc(0))]);
  return {slot,width:side,height:side,visiblePixels:visible,transparentPixels:transparent,sha256:createHash("sha256").update(png).digest("hex"),byteSize:png.length,base64:png.toString("base64")};
}
const dest=process.argv[2];
if(!dest||process.argv.length!==3)throw Error("Provide a new local output directory");
const out=resolve(dest);
const assets=Object.fromEntries(slots.map(slot=>[slot,layer(slot)]));
if(new Set(slots.map(s=>assets[s].sha256)).size!==slots.length)throw Error("DUPLICATE_LAYER");
mkdirSync(out,{recursive:false});
for(const s of slots)writeFileSync(join(out,s+".png"),Buffer.from(assets[s].base64,"base64"),{flag:"wx"});
writeFileSync(join(out,"manifest.json"),JSON.stringify({schema:"PAP2468_SYNTHETIC_AVATAR_ASSETS_V1",assets},null,2)+"\n",{flag:"wx"});
console.log(JSON.stringify(slots.map(s=>{const {base64,...summary}=assets[s];return summary;})));
