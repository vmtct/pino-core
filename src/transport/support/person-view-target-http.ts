// PAP-2454: unmounted target-origin HTTP contract; not a Core public route.
import type {RequestContext} from "../../app/request-context";
import {parsePersonViewReadRoute,type SupportReadOperation} from "./person-view-read-route";
import type {PersonViewBoundSessionControl} from "../../modules/access-control/application/person-view-bound-session-control";
import type {PersonViewSelection} from "../../modules/access-control/application/person-view-eligibility";
import {isCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";

type Surface=PersonViewSelection["surface"];
type Id=CanonicalId<"person_view_session">;
type Control=Pick<PersonViewBoundSessionControl,"activate"|"exit"|"requireRead">;
type Authority=Awaited<ReturnType<Control["requireRead"]>>;
type Credential=Readonly<{id:Id;secret:string}>;
const cookie="__Host-pino-person-view";
const headers={"cache-control":"private, no-store","referrer-policy":"no-referrer","x-content-type-options":"nosniff"};
const kinds={TOS:"TOS_SELF_PROFILE",BO:"BO_CENTER_STAFF_DIRECTORY",PINER:"PINER_PRIVATE_PORTFOLIO"} as const;
function error(status:number){return Response.json({error:{message:"Support request denied"}},{status,headers});}
function credential(id:unknown,secret:unknown):Credential|null {
  return typeof id==="string"&&isCanonicalId(id)&&typeof secret==="string"&&/^[0-9a-f]{64}$/.test(secret)?Object.freeze({id:id as Id,secret}):null;
}
function readCookie(request:Request):Credential|null {
  const entries=(request.headers.get("cookie")??"").split(";").map(x=>x.trim()).filter(x=>x.startsWith(cookie+"="));
  if(entries.length!==1)return null;
  const [id,secret,...extra]=entries[0]!.slice(cookie.length+1).split(".");
  return extra.length?null:credential(id,secret);
}
function setCookie(value:string,maxAge:number){return cookie+"="+value+"; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age="+maxAge;}
function response(status:number,cookieValue?:string){
  return new Response(null,{status,headers:cookieValue?{...headers,"set-cookie":cookieValue}:headers});
}
export function createPersonViewTargetHttp(config:Readonly<{origin:string;surface:Surface}>,control:Control,
  read:(operation:SupportReadOperation,requireCurrent:()=>Promise<Authority>)=>Promise<Response>,clock:()=>Date=()=>new Date()){
  const origin=new URL(config.origin),surface=config.surface;
  if(origin.protocol!=="https:"||origin.origin!==config.origin||!Object.hasOwn(kinds,surface))throw new Error("Invalid support origin configuration");
  return async(request:Request,context:RequestContext):Promise<Response>=>{
    try{
      const url=new URL(request.url);
      if((context.environment!=="staging"&&context.environment!=="development")||url.origin!==origin.origin||url.username||url.password||url.hash||
        request.headers.has("authorization"))return error(403);
      const path=url.pathname,post=request.method==="POST",get=request.method==="GET";
      if(post){
        if(url.search||request.headers.get("origin")!==origin.origin||request.headers.get("sec-fetch-site")!=="same-origin"||
           request.headers.get("x-pino-person-view")!=="1")return error(403);
        if(path==="/support/view/activate"){
          if(request.headers.get("content-type")!=="application/json"||(request.headers.get("cookie")??"").split(";").some(x=>x.trim().startsWith(cookie+"=")))return error(403);
          const stream=request.body?.getReader();if(!stream)return error(400);
          const chunks:Uint8Array[]=[];let size=0;
          try{for(;;){const next=await stream.read();if(next.done)break;size+=next.value.byteLength;if(size>512){await stream.cancel();return error(400);}chunks.push(next.value);}}finally{stream.releaseLock();}
          const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
          const data:unknown=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
          if(!data||typeof data!=="object"||Array.isArray(data)||Object.keys(data).sort().join(",")!=="launch,sessionId")return error(400);
          const dto=data as {sessionId:unknown;launch:unknown},launch=credential(dto.sessionId,dto.launch);
          if(!launch)return error(400);
          const active=await control.activate(context,surface,launch.id,launch.secret);
          const token=credential(active.sessionId,active.secret),seconds=Math.floor((Date.parse(active.expiresAt)-clock().getTime())/1000);
          if(!token||token.id!==launch.id||active.surface!==surface||!Number.isFinite(seconds)||seconds<1||seconds>900)return error(403);
          return response(204,setCookie(token.id+"."+token.secret,seconds));
        }
        if(path==="/support/view/exit"){
          if(request.body!==null)return error(400);
          const token=readCookie(request);if(!token)return error(403);
          await control.exit(context,surface,token.id,token.secret);
          return response(204,setCookie("",0));
        }
        return error(404);
      }
      if(!get||!["/support/view/profile","/support/view/directory","/support/view/portfolio"].includes(path))return error(404);
      if(path!==({TOS:"/support/view/profile",BO:"/support/view/directory",PINER:"/support/view/portfolio"} as const)[surface]||
        (surface!=="PINER"&&url.search)||request.headers.get("sec-fetch-site")!=="same-origin"||
        (request.headers.has("origin")&&request.headers.get("origin")!==origin.origin))return error(403);
      const operation=parsePersonViewReadRoute(surface,url);if(!operation)return error(400);
      const token=readCookie(request);if(!token)return error(403);
      const current=()=>control.requireRead(context,surface,token.id,token.secret,kinds[surface]);
      await current();
      const result=await read(operation,current);
      await current();
      // Do not relay redirects, cookies or arbitrary upstream response headers.
      if(result.status>=300&&result.status<400)return error(403);
      const contentType=result.headers.get("content-type");
      return new Response(result.body,{status:result.status,headers:{...headers,...(contentType?{"content-type":contentType}:{})}});
    }catch{return error(403);}
  };
}
