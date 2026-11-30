// PAP-2454: browser handoff protocol only; no window creation, storage or URL credentials.
import {isCanonicalId} from "../../platform/ids/canonical-id";
import type {PersonViewSelection} from "../../modules/access-control/application/person-view-eligibility";
type Surface=PersonViewSelection["surface"];
type Source=object;
type Incoming=Readonly<{origin:string;source:Source|null;data:unknown}>;
type Send=(source:Source,message:Readonly<Record<string,unknown>>,targetOrigin:string)=>void;
type Credential=Readonly<{sessionId:string;launch:string;expiresAt:string;surface:Surface}>;
type Issued=Credential&Readonly<{targetOrigin:string;targetPath:string}>;
const hex64=(x:unknown):x is string=>typeof x==="string"&&/^[0-9a-f]{64}$/.test(x);
function exact(x:unknown,keys:string[]):Record<string,unknown>|null{
  if(!x||typeof x!=="object"||Array.isArray(x)||Object.keys(x).sort().join(",")!==[...keys].sort().join(","))return null;
  return x as Record<string,unknown>;
}
function trustedOrigin(value:string){
  const u=new URL(value);
  if(u.protocol!=="https:"||u.origin!==value)throw new Error("Invalid handoff origin");
  return value;
}
function credential(data:Record<string,unknown>,surface:Surface,now:number):Credential|null{
  if(typeof data.sessionId!=="string"||!isCanonicalId(data.sessionId)||!hex64(data.launch)||data.surface!==surface||typeof data.expiresAt!=="string")return null;
  const expires=Date.parse(data.expiresAt);
  if(!Number.isFinite(expires)||expires<=now||expires-now>900000)return null;
  return Object.freeze({sessionId:data.sessionId,launch:data.launch,expiresAt:data.expiresAt,surface});
}
// Caller pins the exact WindowProxy obtained from its deliberate launch action.
export function createHoHandoff(hoOrigin:string,targetOrigin:string,surface:Surface,target:Source,send:Send,now=()=>Date.now()){
  if(trustedOrigin(hoOrigin)===trustedOrigin(targetOrigin))throw new Error("Handoff origins must differ");
  let done=false,nonce:string|null=null;
  return Object.freeze({
    ready(event:Incoming):boolean{
      if(done||nonce||event.origin!==targetOrigin||event.source!==target)return false;
      const d=exact(event.data,["type","nonce","surface"]);
      if(!d||d.type!=="PINO_VIEW_READY"||d.surface!==surface||!hex64(d.nonce))return false;
      nonce=d.nonce;return true;
    },
    deliver(raw:Issued):boolean{
      if(done||!nonce)return false;
      const d=exact(raw,["sessionId","launch","expiresAt","surface","targetOrigin","targetPath"]);
      if(!d||d.targetOrigin!==targetOrigin||d.targetPath!=="/support/view/launch")return false;
      const token=credential(d,surface,now());if(!token)return false;
      done=true;const n=nonce;nonce=null;
      send(target,Object.freeze({type:"PINO_VIEW_LAUNCH",nonce:n,...token}),targetOrigin);return true;
    },
    cancel(){done=true;nonce=null;},
  });
}
// Target captures its original opener exactly once. Caller removes listeners and
// detaches opener on consume/cancel, then posts only to its same-origin activation.
export function createTargetHandoff(hoOrigin:string,targetOrigin:string,surface:Surface,opener:Source,send:Send,now=()=>Date.now()){
  if(trustedOrigin(hoOrigin)===trustedOrigin(targetOrigin))throw new Error("Handoff origins must differ");
  let nonce:string|null=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,"0")).join("");
  let announced=false;
  return Object.freeze({
    announce():boolean{
      if(!nonce||announced)return false;announced=true;
      send(opener,Object.freeze({type:"PINO_VIEW_READY",nonce,surface}),hoOrigin);return true;
    },
    receive(event:Incoming):Credential|null{
      if(!nonce||!announced||event.origin!==hoOrigin||event.source!==opener)return null;
      const d=exact(event.data,["type","nonce","surface","sessionId","launch","expiresAt"]);
      if(!d||d.type!=="PINO_VIEW_LAUNCH"||d.nonce!==nonce)return null;
      const token=credential(d,surface,now());if(!token)return null;
      nonce=null;return token;
    },
    cancel(){nonce=null;},
  });
}
