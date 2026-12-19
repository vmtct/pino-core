/** PAP-2935: bounded PNG/WebP canvas inspection; does not decode pixel data. */
export function imageCanvas(bytes:Uint8Array,mimeType:"image/png"|"image/webp"):{width:number;height:number}|null{
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const tag=(offset:number,len:number)=>String.fromCharCode(...bytes.subarray(offset,offset+len));
  const dimensions=(width:number,height:number)=>width>0&&height>0&&width<=0x1000000&&height<=0x1000000?{width,height}:null;
  if(mimeType==="image/png"){
    if(bytes.length<33||[137,80,78,71,13,10,26,10].some((b,i)=>bytes[i]!==b)||view.getUint32(8)!==13||tag(12,4)!=="IHDR")return null;
    return dimensions(view.getUint32(16),view.getUint32(20));
  }
  if(bytes.length<20||tag(0,4)!=="RIFF"||tag(8,4)!=="WEBP"||view.getUint32(4,true)+8!==bytes.length)return null;
  for(let at=12;at+8<=bytes.length;){
    const type=tag(at,4),size=view.getUint32(at+4,true),start=at+8,end=start+size;
    if(end>bytes.length)return null;
    if(type==="VP8X"){
      if(size!==10)return null;
      const u24=(i:number)=>bytes[i]!+bytes[i+1]!*256+bytes[i+2]!*65536;
      return dimensions(1+u24(start+4),1+u24(start+7));
    }
    if(type==="VP8L"){
      if(size<5||bytes[start]!==0x2f)return null;
      const bits=view.getUint32(start+1,true);
      if((bits>>>29)!==0)return null;
      return dimensions((bits&0x3fff)+1,((bits>>>14)&0x3fff)+1);
    }
    if(type==="VP8 "){
      if(size<10||(bytes[start]!&1)!==0||bytes[start+3]!==0x9d||bytes[start+4]!==0x01||bytes[start+5]!==0x2a)return null;
      return dimensions(view.getUint16(start+6,true)&0x3fff,view.getUint16(start+8,true)&0x3fff);
    }
    at=end+(size&1);
  }
  return null;
}
