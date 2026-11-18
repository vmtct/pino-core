/** PAP-2139 / PNR-WORLD: bounded structural GIF validation for the private World upload path.
 * Does not decode compressed pixels; no acceptance of arbitrary files on signature alone.
 */
export function isWorldGif(bytes:Uint8Array):boolean{
  if(bytes.length<14||bytes.length>8*1024*1024)return false;
  const signature=String.fromCharCode(...bytes.subarray(0,6));
  if(signature!=="GIF87a"&&signature!=="GIF89a")return false;
  const u16=(at:number)=>(bytes[at]??0)|((bytes[at+1]??0)<<8);
  const width=u16(6),height=u16(8),validSize=(w:number,h:number)=>w>0&&h>0&&w<=8192&&h<=8192&&w*h<=16777216;
  if(!validSize(width,height))return false;
  let p=13,frames=0,totalPixels=0;
  const global=bytes[10]??0,globalTable=Boolean(global&128);
  const tableBytes=(packed:number)=>3*(1<<((packed&7)+1));
  if(globalTable)p+=tableBytes(global);
  if(p>=bytes.length)return false;
  function blocks(requireData:boolean):boolean{
    let hasData=false;
    while(p<bytes.length){
      const n=bytes[p++]!;
      if(n===0)return !requireData||hasData;
      if(p+n>bytes.length)return false;
      hasData=true;p+=n;
    }
    return false;
  }
  while(p<bytes.length){
    const marker=bytes[p++]!;
    if(marker===0x3b)return frames>0&&p===bytes.length;
    if(marker===0x21){
      if(p>=bytes.length)return false;
      const label=bytes[p++]!;
      if(label===0xf9){
        if(p+6>bytes.length||bytes[p]!==4||bytes[p+5]!==0)return false;
        p+=6;continue;
      }
      if(label===0xff||label===0x01){
        const expected=label===0xff?11:12;
        if(bytes[p++]!==expected||p+expected>bytes.length)return false;
        p+=expected;
      }else if(label!==0xfe)return false;
      if(!blocks(false))return false;
      continue;
    }
    if(marker!==0x2c||p+9>bytes.length)return false;
    const left=u16(p),top=u16(p+2),w=u16(p+4),h=u16(p+6),packed=bytes[p+8]!;
    if(!validSize(w,h)||left+w>width||top+h>height)return false;
    frames++;totalPixels+=w*h;
    // Bound animation resource usage as well as the logical screen.
    if(frames>1024||totalPixels>268435456)return false;
    p+=9;
    if(packed&128)p+=tableBytes(packed);
    else if(!globalTable)return false;
    if(p>=bytes.length)return false;
    const minimumCodeSize=bytes[p++]!;
    if(minimumCodeSize<2||minimumCodeSize>8||!blocks(true))return false;
  }
  return false;
}
