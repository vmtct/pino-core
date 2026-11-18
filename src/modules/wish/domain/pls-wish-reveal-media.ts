/** PAP-2030 / PNR-WISH. Versioned reveal reference only; no upload or media authority. */
export type WishRevealMedia=Readonly<{"3":string|null;"4":string|null;"5":string|null}>;
export function parseWishRevealMedia(raw:unknown):WishRevealMedia {
 const invalid=():never=>{throw Error("WISH_INVALID_REVEAL_MEDIA");};
 if(!raw||typeof raw!=="object"||Array.isArray(raw))return invalid();
 const v=raw as Record<string,unknown>;
 if(Object.keys(v).length!==3||!["3","4","5"].every(k=>Object.hasOwn(v,k)))return invalid();
 function url(x:unknown):string|null{
  if(x===null)return null;
  if(typeof x!=="string"||x!==x.trim()||x.length>2048)return invalid();
  let u:URL;try{u=new URL(x);}catch{return invalid();}
  if(u.origin!=="https://assets.pinohouse.art"||u.username||u.password||u.search||u.hash||u.href!==x||!/^\/[A-Za-z0-9_/-]+\.(mp4|webm)$/i.test(u.pathname))return invalid();
  return x;
 }
 return {"3":url(v["3"]),"4":url(v["4"]),"5":url(v["5"])};
}
export function policyRevealMedia(definition:unknown):WishRevealMedia {
 if(!definition||typeof definition!=="object"||Array.isArray(definition))throw Error("WISH_INVALID_POLICY");
 const r=definition as Record<string,unknown>;
 return Object.hasOwn(r,"media")?parseWishRevealMedia(r.media):{"3":null,"4":null,"5":null};
}
