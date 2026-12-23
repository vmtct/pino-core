/** PAP-1428 / PAP-1097 protected BO media boundary tests (no real R2/D1 writes). */
import {describe,it,expect} from "vitest";
import {scopedHeadwear,readAuthorizedSelfLoadoutMedia} from "../src/transport/bo/pinoria-self-loadout-media";
import type {SelfLoadoutResult} from "../src/modules/pinoria/application/pinoria-self-loadout-service";

const png=Uint8Array.from([137,80,78,71,13,10,26,10,1,2,3,4,5,6]);
const itemId="01a194f0-9bd0-7896-89a0-677a620e3ecd";
const id2="01a194f0-9bd0-7896-89a0-677a620e3ece";
const key="pinoria/item/uploads/synthetic-test.png";
const SLOTS=["AURA_GROUND","AURA_BACK","BACK","OUTFIT","HAIR","FACE","HEADWEAR","PATH_MARK"] as const;
async function sha(){
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",png)),b=>b.toString(16).padStart(2,"0")).join("");
}
function loadout(hash:string,selected=true,activeItem=itemId):SelfLoadoutResult{
  const slots=Object.fromEntries(SLOTS.map(slot=>[slot,slot==="HAIR"&&selected?
    {itemId:activeItem,slot,displayName:"Tóc kiểm thử",itemRevision:3,assetKey:key,
      assetMimeType:"image/png",assetSha256:hash,positionX:0.5,positionY:0.1,scale:1,rotationDegrees:null}:null]));
  return {selfId:"01a18140-10b8-70d3-ad6b-3e747a0cddea",version:3,ready:false,slots,renderStack:[],updatedAt:null} as unknown as SelfLoadoutResult;
}
function bucket(hash:string,options:{contentType?:string;source?:string;hash?:string;bytes?:Uint8Array;size?:number}={}){
  const seen:string[]=[];
  const object={
    size:options.size??png.byteLength,
    httpMetadata:{contentType:options.contentType??"image/png"},
    customMetadata:{source:options.source??"PNR-ITEM/V1",contentSha256:options.hash??hash},
    arrayBuffer:()=>{const b=options.bytes??png;return Promise.resolve(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength));},
  };
  return {seen,handle:{get:(objectKey:string)=>{seen.push(objectKey);return Promise.resolve(object);}} as unknown as Pick<R2Bucket,"get">};
}
describe("PAP-1428 private BO Self Item media (slot-based)",()=>{
  it("only reads persisted slot key and returns immutable verified media, with two authorization checks",async()=>{
    const hash=await sha(),r=bucket(hash),calls:string[]=[];
    const read=()=>{calls.push("read");return Promise.resolve(loadout(hash));};
    const authorize=()=>{calls.push("auth");return Promise.resolve();};
    const output=await readAuthorizedSelfLoadoutMedia("HAIR",read,authorize,r.handle);
    expect(output.mimeType).toBe("image/png");
    expect(output.byteSize).toBe(png.byteLength);
    expect(Buffer.from(output.bytesBase64,"base64").equals(Buffer.from(png))).toBe(true);
    expect(r.seen).toEqual([key]);
    expect(calls).toEqual(["auth","read","read","auth"]);
  });
  it("does not fetch R2 for empty slot (no unauthorized item ID probing)",async()=>{
    const hash=await sha(),r=bucket(hash);
    await expect(readAuthorizedSelfLoadoutMedia("FACE",()=>Promise.resolve(loadout(hash)),()=>Promise.resolve(),r.handle)).rejects.toMatchObject({httpStatus:404});
    expect(r.seen).toEqual([]);
  });
  it("denies stale/mismatched metadata, mismatched content, byte size and forged source",async()=>{
    const hash=await sha();
    const cases=[
      {source:"OTHER"}, {hash:"a".repeat(64)}, {contentType:"image/jpeg"},
      {bytes:Uint8Array.from([1,2,3])}, {size:999999},
    ];
    for(const options of cases){
      const r=bucket(hash,options);
      await expect(readAuthorizedSelfLoadoutMedia("HAIR",()=>Promise.resolve(loadout(hash)),()=>Promise.resolve(),r.handle)).rejects.toMatchObject({httpStatus:404});
    }
  });
  it("rechecks persisted slot after R2 read: revoked or replaced equipment fails closed",async()=>{
    const hash=await sha(),r=bucket(hash);
    let count=0;
    await expect(readAuthorizedSelfLoadoutMedia("HAIR",()=>Promise.resolve(++count===1?loadout(hash):loadout(hash,false)),()=>Promise.resolve(),r.handle)).rejects.toMatchObject({httpStatus:404});
    count=0;
    await expect(readAuthorizedSelfLoadoutMedia("HAIR",()=>Promise.resolve(++count===1?loadout(hash):loadout(hash,true,id2)),()=>Promise.resolve(),r.handle)).rejects.toMatchObject({httpStatus:404});
  });
  it("denied actor never reaches Self projection or media bucket",async()=>{
    const hash=await sha(),r=bucket(hash);
    let reads=0;
    await expect(readAuthorizedSelfLoadoutMedia("HAIR",()=>{reads++;return Promise.resolve(loadout(hash));},()=>Promise.reject(Error("FORBIDDEN")),r.handle)).rejects.toThrow("FORBIDDEN");
    expect(reads).toBe(0);expect(r.seen).toEqual([]);
  });
  it("rejects forged snapshot asset sha before making any media call",async()=>{
    const r=bucket("a".repeat(64));
    await expect(readAuthorizedSelfLoadoutMedia("HAIR",()=>Promise.resolve(loadout("invalid-hash")),()=>Promise.resolve(),r.handle)).rejects.toMatchObject({httpStatus:404});
    expect(r.seen).toEqual([]);
  });
});

it("PAP-2974 binds BO layers to the equipped revision, source, slot and version",async()=>{
 const asset={key,sha256:"a".repeat(64)};
 const part={key:"pinoria/item/uploads/"+"b".repeat(64)+".png",mimeType:"image/png",sha256:"c".repeat(64)};
 const snapshot_json=JSON.stringify({slot:"HEADWEAR",asset,headwearLayers:{sourceSha256:asset.sha256,front:part,back:{...part,sha256:"d".repeat(64)}}});
 const db={prepare:(sql:string)=>{expect(sql).toContain("action='PUBLISHED'");return {bind:(id:string,v:number)=>{
  expect([id,v]).toEqual([itemId,7]);return {first:()=>Promise.resolve({snapshot_json})};
 }}}} as unknown as D1Database;
 const hat={slot:"HEADWEAR",itemId,itemRevision:7,assetKey:key,assetSha256:asset.sha256};
 const q={layer:"front",version:3};
 expect((await scopedHeadwear(db,hat,q,3)).assetSha256).toBe(part.sha256);
 expect((await scopedHeadwear(db,hat,{...q,layer:"back"},3)).assetSha256).toBe("d".repeat(64));
 for(const wrong of [{...hat,slot:"HAIR"},{...hat,assetKey:"other"}])await expect(scopedHeadwear(db,wrong,q,3)).rejects.toMatchObject({httpStatus:404});
 for(const wrong of [{...q,version:4},{...q,key},{...q,layer:"other"}])await expect(scopedHeadwear(db,hat,wrong,3)).rejects.toMatchObject({httpStatus:404});
});
