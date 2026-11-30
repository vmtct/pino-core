// PAP-2454: unmounted HO-only issuance boundary. No ordinary session crosses origins.
import type {RequestContext} from "../../app/request-context";
import type {PersonViewBoundSessionIssuer} from "../../modules/access-control/application/person-view-bound-session-issuer";
import {parsePersonViewSelection,type PersonViewSelection} from "../../modules/access-control/application/person-view-eligibility";
import {isCanonicalId} from "../../platform/ids/canonical-id";
type Surface=PersonViewSelection["surface"];
type Config=Readonly<{origin:string;targets:Readonly<Record<Surface,string>>}>;
const surfaces=["BO","TOS","PINER"] as const;
const headers={"cache-control":"private, no-store","referrer-policy":"no-referrer","x-content-type-options":"nosniff"};
const deny=(status:number)=>Response.json({error:{message:"Support launch denied"}},{status,headers});
function origin(value:string):string{
  const u=new URL(value);
  if(u.protocol!=="https:"||u.origin!==value)throw new Error("Invalid support origin");
  return u.origin;
}
async function boundedJson(request:Request):Promise<unknown>{
  const reader=request.body?.getReader();if(!reader)throw new Error("Missing body");
  const chunks:Uint8Array[]=[];let size=0;
  try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>4096){await reader.cancel();throw new Error("Oversized body");}chunks.push(part.value);}}finally{reader.releaseLock();}
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
export function createPersonViewHoHttp(config:Config,issuer:Pick<PersonViewBoundSessionIssuer,"issue">,
  normalHoSession:(request:Request,context:RequestContext)=>Promise<string|null>,clock:()=>Date=()=>new Date()){
  const ho=origin(config.origin);
  const targets=Object.freeze({BO:origin(config.targets.BO),TOS:origin(config.targets.TOS),PINER:origin(config.targets.PINER)});
  if(surfaces.some(s=>targets[s]===ho)||new Set(surfaces.map(s=>targets[s])).size!==3)throw new Error("Support origins must be isolated");
  return async(request:Request,context:RequestContext):Promise<Response>=>{
    try{
      const url=new URL(request.url);
      if((context.environment!=="development"&&context.environment!=="staging")||url.origin!==ho||url.username||url.password||url.hash||url.search||
        request.method!=="POST"||request.headers.get("origin")!==ho||request.headers.get("sec-fetch-site")!=="same-origin"||
        request.headers.get("x-pino-person-view")!=="1"||request.headers.get("content-type")!=="application/json"||request.headers.has("authorization")||
        (context.actor?.actorType==="user"&&context.actor.support))return deny(403);
      const person=/^\/support\/persons\/([^/]+)\/issue$/.exec(url.pathname)?.[1];
      if(!person||!isCanonicalId(person))return deny(404);
      const data=await boundedJson(request);
      if(!data||typeof data!=="object"||Array.isArray(data)||Object.keys(data).sort().join(",")!=="password,reason,selection")return deny(400);
      const input=data as {selection:unknown;password:unknown;reason:unknown};
      const selection=parsePersonViewSelection(input.selection);
      if(selection.personId!==person||typeof input.password!=="string"||!input.password||input.password.length>1024||
        typeof input.reason!=="string"||input.reason.trim().length<3||input.reason.trim().length>500)return deny(400);
      const session=await normalHoSession(request,context);
      if(!session||!(/^[A-Za-z0-9_-]{43}$/).test(session))return deny(403);
      const result=await issuer.issue(context,session,{selection,password:input.password,reason:input.reason});
      const expires=Date.parse(result.expiresAt)-clock().getTime();
      if(result.surface!==selection.surface||!isCanonicalId(result.sessionId)||!(/^[0-9a-f]{64}$/).test(result.launch)||
        !Number.isFinite(expires)||expires<=0||expires>900000)return deny(403);
      return Response.json({data:{sessionId:result.sessionId,launch:result.launch,expiresAt:result.expiresAt,surface:result.surface,
        targetOrigin:targets[result.surface],targetPath:"/support/view/launch"}},{status:200,headers});
    }catch{return deny(403);}
  };
}
