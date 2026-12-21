// PAP-2958 TOS Tiếp Tân. Internal proof of a recent exact match, never an
// authorization grant. Resolve scope and current Lead again before verification.
export interface ReceptionMatch {
  actorId:string;
  assignmentId:string;
  centerId:string;
  leadId:string;
  version:number;
  normalizedPhone:string;
}

const lifetimeMs = 5 * 60_000;
const encoder = new TextEncoder();

function payload(match:ReceptionMatch, issuedAt:number) {
  const {actorId,assignmentId,centerId,leadId,version,normalizedPhone} = match;
  if (![actorId,assignmentId,centerId,leadId].every(id=>typeof id==="string" && id.trim().length>0)
    || !Number.isSafeInteger(version) || version<1 || !/^0[35789][0-9]{8}$/.test(normalizedPhone)) {
    throw new TypeError("Invalid reception match");
  }
  return encoder.encode(JSON.stringify(["reception.confirm.v1",issuedAt,actorId,
    assignmentId,centerId,leadId,version,normalizedPhone]));
}

export function receptionConfirmation(secret:string, clock:()=>number=Date.now) {
  const bytes=encoder.encode(secret);
  if (bytes.length<32) throw new Error("Reception confirmation unavailable");
  const key=crypto.subtle.importKey("raw",bytes,{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
  return {
    async issue(match:ReceptionMatch):Promise<string>{
      const issuedAt=clock();
      if (!Number.isSafeInteger(issuedAt) || issuedAt<0) throw new Error("Invalid clock");
      const signature=await crypto.subtle.sign("HMAC",await key,payload(match,issuedAt));
      return String(issuedAt)+"."+Array.from(new Uint8Array(signature),n=>n.toString(16).padStart(2,"0")).join("");
    },
    async verify(match:ReceptionMatch,token:unknown):Promise<boolean>{
      if (typeof token!=="string" || !/^(0|[1-9][0-9]{0,15})\.[0-9a-f]{64}$/.test(token)) return false;
      const dot=token.indexOf(".");
      const issuedAt=Number(token.slice(0,dot));
      const now=clock();
      if (!Number.isSafeInteger(now) || !Number.isSafeInteger(issuedAt) ||
          now<issuedAt || now-issuedAt>=lifetimeMs) return false;
      const signature=new Uint8Array(32);
      for(let i=0;i<32;i++) signature[i]=parseInt(token.slice(dot+1+i*2,dot+3+i*2),16);
      return crypto.subtle.verify("HMAC",await key,signature,payload(match,issuedAt));
    },
  };
}
