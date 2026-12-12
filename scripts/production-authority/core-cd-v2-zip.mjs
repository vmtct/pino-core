// PAP-2697: bounded GitHub transport ZIP validation, in-memory only.
// Accept one exact regular-file ZIP32 entry. No extraction or filesystem writes.
import {inflateRawSync} from 'node:zlib';
import {check,digest,hashBytes,positive} from './core-cd-v2-canonical.mjs';
const MAX_ZIP=64*1024*1024, MAX_ENTRY=48*1024*1024;
const table=Uint32Array.from({length:256},(_,i)=>{let v=i;for(let j=0;j<8;j++)v=(v&1)?(0xedb88320^(v>>>1)):(v>>>1);return v>>>0;});
export function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=table[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function validateExtra(buf){
 let off=0;
 while(off<buf.length){check(off+4<=buf.length,'ZIP_EXTRA_TRUNCATED');const kind=buf.readUInt16LE(off),size=buf.readUInt16LE(off+2);off+=4;check(kind!==1&&kind!==0x9901&&off+size<=buf.length,'ZIP64_ENCRYPTED_OR_INVALID_EXTRA');off+=size;}
}
export function extractSingleArtifactZip(zip,{name,zipSha256,sizeInBytes,maxEntryBytes=MAX_ENTRY}={}){
 check(Buffer.isBuffer(zip)&&zip.length>=98&&zip.length<=MAX_ZIP,'ZIP_SIZE_LIMIT');
 check(typeof name==='string'&&/^[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(name)&&digest(zipSha256)&&positive(sizeInBytes)&&zip.length===sizeInBytes&&hashBytes(zip)===zipSha256,'ZIP_TRANSPORT_IDENTITY');
 check(positive(maxEntryBytes)&&maxEntryBytes<=MAX_ENTRY,'ZIP_ENTRY_LIMIT_INVALID');
 const nameBytes=Buffer.from(name,'ascii'),e=zip.length-22;
 check(zip.readUInt32LE(e)===0x06054b50&&zip.readUInt16LE(e+4)===0&&zip.readUInt16LE(e+6)===0&&zip.readUInt16LE(e+8)===1&&zip.readUInt16LE(e+10)===1&&zip.readUInt16LE(e+20)===0,'ZIP_SINGLE_DISK_SINGLE_ENTRY_REQUIRED');
 const csize=zip.readUInt32LE(e+12),c=zip.readUInt32LE(e+16);
 check(c>=30&&csize>=46&&c+csize===e,'ZIP_CENTRAL_RANGE');
 check(zip.readUInt32LE(c)===0x02014b50,'ZIP_CENTRAL_SIGNATURE');
 const made=zip.readUInt16LE(c+4),need=zip.readUInt16LE(c+6),flags=zip.readUInt16LE(c+8),method=zip.readUInt16LE(c+10);
 const crc=zip.readUInt32LE(c+16),compressed=zip.readUInt32LE(c+20),uncompressed=zip.readUInt32LE(c+24);
 const nl=zip.readUInt16LE(c+28),xl=zip.readUInt16LE(c+30),cl=zip.readUInt16LE(c+32),disk=zip.readUInt16LE(c+34),attrs=zip.readUInt32LE(c+38),local=zip.readUInt32LE(c+42);
 check(need<=20&&(flags&~0x0808)===0&&[0,8].includes(method)&&disk===0&&local===0&&cl===0,'ZIP_UNSUPPORTED_FORMAT');
 check(nl===nameBytes.length&&c+46+nl+xl===e&&zip.subarray(c+46,c+46+nl).equals(nameBytes),'ZIP_WRONG_ENTRY_NAME');
 // Unix mode, if set, must be regular. Reject DOS directory bit too.
 const mode=(attrs>>>16)&0xf000;
 check((made>>>8)!==3||mode===0||mode===0x8000,'ZIP_NONREGULAR_ENTRY');
 check((attrs&0x10)===0,'ZIP_DIRECTORY_ENTRY');
 validateExtra(zip.subarray(c+46+nl,e));
 check(uncompressed>0&&uncompressed<=maxEntryBytes&&compressed>0&&compressed<=MAX_ZIP&&(method!==0||compressed===uncompressed),'ZIP_ENTRY_SIZE');
 check(zip.readUInt32LE(0)===0x04034b50&&zip.readUInt16LE(4)===need&&zip.readUInt16LE(6)===flags&&zip.readUInt16LE(8)===method,'ZIP_LOCAL_HEADER_DRIFT');
 const localCrc=zip.readUInt32LE(14),localCompressed=zip.readUInt32LE(18),localUncompressed=zip.readUInt32LE(22),ln=zip.readUInt16LE(26),lx=zip.readUInt16LE(28);
 check(ln===nl&&zip.subarray(30,30+ln).equals(nameBytes),'ZIP_LOCAL_NAME_DRIFT');
 const start=30+ln+lx,end=start+compressed;
 check(start<=c&&end<=c,'ZIP_LOCAL_RANGE');
 validateExtra(zip.subarray(30+ln,start));
 if(flags&8){
  check([0,crc].includes(localCrc)&&[0,compressed].includes(localCompressed)&&[0,uncompressed].includes(localUncompressed),'ZIP_DESCRIPTOR_HEADER_DRIFT');
  const length=c-end;check(length===12||length===16,'ZIP_DESCRIPTOR_LENGTH');
  const d=end+(length===16?4:0);if(length===16)check(zip.readUInt32LE(end)===0x08074b50,'ZIP_DESCRIPTOR_SIGNATURE');
  check(zip.readUInt32LE(d)===crc&&zip.readUInt32LE(d+4)===compressed&&zip.readUInt32LE(d+8)===uncompressed,'ZIP_DESCRIPTOR_DRIFT');
 }else check(end===c&&localCrc===crc&&localCompressed===compressed&&localUncompressed===uncompressed,'ZIP_LOCAL_METADATA_DRIFT');
 const payload=method===0?Buffer.from(zip.subarray(start,end)):inflateRawSync(zip.subarray(start,end),{maxOutputLength:uncompressed});
 check(payload.length===uncompressed&&crc32(payload)===crc,'ZIP_CONTENT_INTEGRITY');
 return payload;
}
