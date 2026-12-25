/** PAP-2524: native Core lesson authority, bounded provider client and private response. */
import {createPrivateLessonReader,parseNotionReference,objectRecord,type NormalizedLesson,type NormalizedBlock,type ProviderClient} from "./notion-private-reader";
export type {ProviderClient} from "./notion-private-reader";
export type Principal={surface:"TOS"|"BO";userId:string;staffMemberId:string|null};
export interface Scope{centerId:string;studentId:string;runningClassId:string;localDate:string;teachingContextKey:string}
export interface LessonContext{principal:Principal;scope:Scope;assignmentId:string;missionId:string}
export interface Mapping{missionId:string;reference:string|null;revision:string;admitted:boolean;title?:string}
export interface Assignment{id:string;missionId:string;centerId:string;studentId:string;contextKey:string;status:string;version:number}
export interface Grant{missionId:string;reference:string;revision:string;assignmentVersion:number;admitted:true;title?:string}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId=(x:unknown):x is string=>typeof x==="string"&&UUID.test(x);
function reject(code:string):never{throw Object.assign(new Error(code),{code});}
const equalScope=(a:Assignment,s:Scope)=>a.centerId===s.centerId&&a.studentId===s.studentId&&a.contextKey===s.teachingContextKey;
const sameGrant=(a:Grant,b:Grant)=>a.missionId===b.missionId&&a.reference===b.reference&&a.revision===b.revision&&a.assignmentVersion===b.assignmentVersion;
interface AuthorityOptions{allowedRoots:readonly string[];authorizeOccurrence:(p:Principal,s:Scope)=>Promise<boolean>;authorizeLessonRead:(p:Principal,s:Scope)=>Promise<boolean>;getAssignment:(p:Principal,centerId:string,assignmentId:string)=>Promise<Assignment|null>;getEditorialMapping:(missionId:string)=>Promise<Mapping|null>}
export async function verifyLessonAssignment({principal,scope,assignmentId,missionId}:LessonContext,
 {authorizeOccurrence,authorizeLessonRead,getAssignment}:Pick<AuthorityOptions,"authorizeOccurrence"|"authorizeLessonRead"|"getAssignment">){
  if(!principal||principal.surface!=="TOS"||!isId(principal.userId)||!isId(principal.staffMemberId)||!scope||
   ![scope.centerId,scope.studentId,scope.runningClassId,assignmentId,missionId].every(isId)||
   typeof scope.teachingContextKey!=="string"||!scope.teachingContextKey||typeof scope.localDate!=="string"||
   !/^\d{4}-\d{2}-\d{2}$/.test(scope.localDate))reject("LESSON_FORBIDDEN");
  if(await authorizeOccurrence(principal,scope)!==true||await authorizeLessonRead(principal,scope)!==true)reject("LESSON_FORBIDDEN");
  const a=await getAssignment(principal,scope.centerId,assignmentId);
  if(!a||a.id!==assignmentId||a.missionId!==missionId||a.status!=="ASSIGNED"||!equalScope(a,scope)||!Number.isSafeInteger(a.version)||a.version<1)reject("LESSON_FORBIDDEN");
  return a;
}
export function createMissionLessonAuthority<C extends LessonContext>({authorizeOccurrence,authorizeLessonRead,getAssignment,getEditorialMapping,allowedRoots}:AuthorityOptions){
 const roots=new Set(allowedRoots);
 if(!roots.size||[...roots].some(x=>!isId(x))||[authorizeOccurrence,authorizeLessonRead,getAssignment,getEditorialMapping].some(x=>typeof x!=="function"))reject("LESSON_NOT_CONFIGURED");
 return async function authorize({principal,scope,assignmentId,missionId}:C):Promise<Grant>{
  const a=await verifyLessonAssignment({principal,scope,assignmentId,missionId},{authorizeOccurrence,authorizeLessonRead,getAssignment});
  const m=await getEditorialMapping(missionId),reference=parseNotionReference(m?.reference);
  if(!m||m.missionId!==missionId||m.admitted!==true||!reference||!roots.has(reference)||typeof m.revision!=="string"||!m.revision)reject("LESSON_SOURCE_UNAVAILABLE");
  return {missionId,reference,revision:m.revision,assignmentVersion:a.version,admitted:true,...(m.title!==undefined?{title:m.title}:{})};
 };
}
// Preserve the receiver required by the Workers global fetch implementation.
const workerFetch:typeof fetch=(...args)=>globalThis.fetch(...args);
// workerd accepts manual, not error. Non-2xx responses are rejected below; never follow Location.
export function createBoundedNotionClient({token,version,fetcher=workerFetch,timeoutMs=8000,maxPending=32,maxJsonBytes=2097152,onFailure}:{token:string;version:string;fetcher?:typeof fetch;timeoutMs?:number;maxPending?:number;maxJsonBytes?:number;onFailure?:(operation:"page"|"children",reason:"network"|"http"|"payload",status?:number)=>void}):ProviderClient{
 if(typeof token!=="string"||!token.trim()||typeof version!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(version))reject("LESSON_PROVIDER_NOT_CONFIGURED");
 let tail:Promise<unknown>=Promise.resolve(),pending=0;
 const request=(path:string):Promise<unknown>=>{
  if(pending>=maxPending)reject("LESSON_PROVIDER_BUSY");pending++;
  const report=(reason:"network"|"http"|"payload",status?:number)=>{try{onFailure?.(path.startsWith("pages/")?"page":"children",reason,status);}catch{/* diagnostics cannot alter the private read result */}};
  const task=tail.then(async():Promise<unknown>=>{
   let response:Response;const headers={Authorization:"Bearer "+token,"Notion-Version":version,Accept:"application/json"};
   try{response=await fetcher("https://api.notion.com/v1/"+path,{method:"GET",headers,redirect:"manual",signal:AbortSignal.timeout(timeoutMs)});}catch{report("network");reject("LESSON_PROVIDER_UNAVAILABLE");}
   if(!response.ok)report("http",response.status);
   if(response.status===429)reject("LESSON_RATE_LIMITED");
   if([401,403,404].includes(response.status))reject("LESSON_SOURCE_UNAVAILABLE");
   if(!response.ok)reject("LESSON_PROVIDER_UNAVAILABLE");
   let bytes:Uint8Array;
   try{bytes=await readBytes(response,maxJsonBytes);}catch{report("payload",response.status);reject("LESSON_INVALID_PROVIDER_RESPONSE");}
   try{return JSON.parse(new TextDecoder().decode(bytes)) as unknown;}catch{report("payload",response.status);reject("LESSON_INVALID_PROVIDER_RESPONSE");}
  });
  tail=task.catch(()=>undefined).finally(()=>{pending--;});return task;
 };
 return {page(id){if(!isId(id))reject("LESSON_REFERENCE_INVALID");return request("pages/"+id);},children(id,cursor){if(!isId(id)||cursor!==undefined&&(typeof cursor!=="string"||cursor.length>512))reject("LESSON_REFERENCE_INVALID");const q=new URLSearchParams({page_size:"100"});if(cursor)q.set("start_cursor",cursor);return request("blocks/"+id+"/children?"+q.toString());}};
}
async function readBytes(response:Response,limit:number):Promise<Uint8Array<ArrayBuffer>>{
 const declared=response.headers.get("content-length");
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>limit))reject("LESSON_SIZE_LIMIT");
 if(!response.body)reject("LESSON_SOURCE_UNAVAILABLE");
 const reader=response.body.getReader(),parts:Uint8Array[]=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();reject("LESSON_SIZE_LIMIT");}parts.push(value);}}finally{reader.releaseLock();}
 const result=new Uint8Array(size);let offset=0;for(const p of parts){result.set(p,offset);offset+=p.byteLength;}return result;
}
const assetTypes=new Set(["image","file","pdf"]);
const noStore={"cache-control":"private, no-store","x-content-type-options":"nosniff"};
const signatures:Record<string,(b:Uint8Array)=>boolean>={
 "image/png":b=>b.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v),
 "image/jpeg":b=>b[0]===255&&b[1]===216&&b[2]===255,
 "image/gif":b=>["GIF87a","GIF89a"].includes(new TextDecoder().decode(b.slice(0,6))),
 "image/webp":b=>new TextDecoder().decode(b.slice(0,4))==="RIFF"&&new TextDecoder().decode(b.slice(8,12))==="WEBP",
 "application/pdf":b=>new TextDecoder().decode(b.slice(0,5))==="%PDF-"
};
function safeMediaUrl(block:Record<string,unknown>,hosts:Set<string>):string|null{
 if(typeof block.type!=="string"||!assetTypes.has(block.type))return null;
 const value=objectRecord(block[block.type]),file=objectRecord(value.file);if(value.type!=="file"||typeof file.url!=="string")return null;
 try{const u=new URL(file.url);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&!u.hash&&hosts.has(u.hostname)?u.href:null;}catch{return null;}
}
function stripUnavailableMedia(blocks:NormalizedBlock[],media:Map<string,string>){
 for(const b of blocks){if(b.mediaPath&&!media.has(b.id))delete b.mediaPath;if(b.children)stripUnavailableMedia(b.children,media);if(b.columns)for(const c of b.columns)stripUnavailableMedia(c.children,media);}
}
interface ServiceOptions<C extends LessonContext>{authorize:(context:C)=>Promise<Grant>;client:ProviderClient;allowedMediaHosts?:readonly string[];fetchMedia?:typeof fetch;ttlMs?:number;maxEntries?:number;maxMediaBytes?:number;clock?:()=>number}
export function createMissionLessonService<C extends LessonContext>({authorize,client,allowedMediaHosts=[],fetchMedia=workerFetch,ttlMs=15000,maxEntries=32,maxMediaBytes=8388608,clock=Date.now}:ServiceOptions<C>){
 if(typeof authorize!=="function"||!client||!Number.isSafeInteger(ttlMs)||ttlMs<0||ttlMs>30000||!Number.isSafeInteger(maxEntries)||maxEntries<1||maxEntries>128)reject("LESSON_NOT_CONFIGURED");
 const hosts=new Set(allowedMediaHosts);
 if([...hosts].some(h=>typeof h!=="string"||!(/^[a-z0-9.-]+$/.test(h))||!h.includes(".")||/^[\d.]+$/.test(h)))reject("LESSON_NOT_CONFIGURED");
 const cache=new Map<string,{doc:NormalizedLesson;expires:number}>();
 const key=(g:Grant,c:C)=>JSON.stringify([c.principal.userId,c.principal.staffMemberId,c.scope.centerId,c.scope.studentId,c.scope.runningClassId,c.scope.localDate,c.scope.teachingContextKey,c.assignmentId,g.missionId,g.reference,g.revision,g.assignmentVersion]);
 async function requireGrant(ctx:C){const g=await authorize(ctx);if(!g||g.admitted!==true||g.missionId!==ctx.missionId||!isId(g.reference)||typeof g.revision!=="string")reject("LESSON_FORBIDDEN");return g;}
 async function recheck(ctx:C,g:Grant){if(!sameGrant(g,await requireGrant(ctx)))reject("LESSON_AUTHORITY_CHANGED");}
 async function fresh(ctx:C,g:Grant){
  const media=new Map<string,string>(),seenIds=new Set<string>();
  const bounded:ProviderClient={page:id=>client.page(id),children:async(id,cursor)=>{
   const r=await client.children(id,cursor),rows=objectRecord(r).results;
   if(!Array.isArray(rows))reject("LESSON_INVALID_PROVIDER_RESPONSE");
   for(const item of rows as unknown[]){const row=objectRecord(item);if(typeof row.id!=="string"||seenIds.has(row.id))reject("LESSON_INVALID_PROVIDER_RESPONSE");seenIds.add(row.id);const url=safeMediaUrl(row,hosts);if(url)media.set(row.id,url);}
   return r;
  }};
  const read=createPrivateLessonReader<C>({authorizeMission:()=>Promise.resolve(g),client:bounded});
  const doc=await read(ctx);stripUnavailableMedia(doc.blocks,media);await recheck(ctx,g);return {doc,media};
 }
 return {
  async read(ctx:C){
   const grant=await requireGrant(ctx),k=key(grant,ctx),now=clock();
   for(const [id,item] of cache)if(item.expires<=now)cache.delete(id);
   const prior=cache.get(k);if(prior){await recheck(ctx,grant);return {document:structuredClone(prior.doc),headers:{...noStore}};}
   const {doc}=await fresh(ctx,grant);
   if(ttlMs){while(cache.size>=maxEntries){const oldest=cache.keys().next();if(oldest.done)break;cache.delete(oldest.value);}cache.set(k,{doc:structuredClone(doc),expires:clock()+ttlMs});}
   return {document:doc,headers:{...noStore}};
  },
  async media(ctx:C,blockId:string){
   if(!isId(blockId))reject("LESSON_MEDIA_UNAVAILABLE");
   const grant=await requireGrant(ctx),{media}=await fresh(ctx,grant),url=media.get(blockId);if(!url)reject("LESSON_MEDIA_UNAVAILABLE");
   let res:Response;try{res=await fetchMedia(url,{method:"GET",redirect:"manual",signal:AbortSignal.timeout(8000)});}catch{reject("LESSON_MEDIA_UNAVAILABLE");}
   if(!res.ok)reject("LESSON_MEDIA_UNAVAILABLE");
   const contentType=(res.headers.get("content-type")??"").split(";")[0]?.trim().toLowerCase()??"",signature=signatures[contentType];
   if(!signature)reject("LESSON_MEDIA_UNAVAILABLE");
   const bytes=await readBytes(res,maxMediaBytes);if(!signature(bytes))reject("LESSON_MEDIA_UNAVAILABLE");
   await recheck(ctx,grant);
   return {bytes,headers:{...noStore,"content-type":contentType,"content-disposition":contentType==="application/pdf"?"attachment":"inline","content-security-policy":"default-src 'none'; sandbox"}};
  }
 };
}
