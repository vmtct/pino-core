// PAP-2524 M2 source-only candidate. Not a mounted runtime or permission grant.
import {createPrivateLessonReader,parseNotionReference} from "./notion-private-reader.mjs";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId=x=>typeof x==="string"&&UUID.test(x);
const reject=code=>{throw Object.assign(new Error(code),{code});};
const equalScope=(a,s)=>a.centerId===s.centerId&&a.studentId===s.studentId&&a.contextKey===s.teachingContextKey;
const sameGrant=(a,b)=>a&&b&&a.missionId===b.missionId&&a.reference===b.reference&&a.revision===b.revision&&a.assignmentVersion===b.assignmentVersion;
const safeClone=x=>structuredClone(x);

// Inputs must be wired to the existing Core server authority; never deserialize principal from request.
export function createMissionLessonAuthority({authorizeOccurrence,authorizeLessonRead,getAssignment,getEditorialMapping,allowedRoots}){
 const roots=new Set(allowedRoots);
 if(!roots.size||[...roots].some(x=>!isId(x))||[authorizeOccurrence,authorizeLessonRead,getAssignment,getEditorialMapping].some(x=>typeof x!=="function"))reject("LESSON_NOT_CONFIGURED");
 return async function authorize({principal,scope,assignmentId,missionId}={}){
  if(!principal||principal.surface!=="TOS"||!isId(principal.userId)||!isId(principal.staffMemberId)||!scope||
   ![scope.centerId,scope.studentId,scope.runningClassId,assignmentId,missionId].every(isId)||
   typeof scope.teachingContextKey!=="string"||!scope.teachingContextKey||typeof scope.localDate!=="string"||
   !/^\d{4}-\d{2}-\d{2}$/.test(scope.localDate))reject("LESSON_FORBIDDEN");
  // Native occurrence READ must validate real principal, TOS, Center, roster, path and date.
  if(await authorizeOccurrence(principal,scope)!==true)reject("LESSON_FORBIDDEN");
  if(await authorizeLessonRead(principal,scope)!==true)reject("LESSON_FORBIDDEN");
  const a=await getAssignment(principal,scope.centerId,assignmentId);
  if(!a||a.id!==assignmentId||a.missionId!==missionId||a.status!=="ASSIGNED"||!equalScope(a,scope)||!Number.isSafeInteger(a.version)||a.version<1)reject("LESSON_FORBIDDEN");
  // Mapping owned by MissionDefinition; no request URL, raw page ID, duplicate catalog writer, or supplemental URL assumption.
  const m=await getEditorialMapping(missionId);
  const reference=parseNotionReference(m?.reference);
  if(!m||m.missionId!==missionId||m.admitted!==true||!reference||!roots.has(reference)||typeof m.revision!=="string"||!m.revision)reject("LESSON_SOURCE_UNAVAILABLE");
  return {missionId,reference,revision:m.revision,assignmentVersion:a.version,admitted:true,title:m.title};
 };
}

// Bounded, fixed-origin, read-only API client, distinct least-privilege credential.
export function createBoundedNotionClient({token,version,fetcher=fetch,timeoutMs=8000,maxPending=32,maxJsonBytes=2097152}={}){
 if(typeof token!=="string"||!token.trim()||typeof version!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(version))reject("LESSON_PROVIDER_NOT_CONFIGURED");
 let tail=Promise.resolve(),pending=0;
 const request=path=>{
  if(pending>=maxPending)reject("LESSON_PROVIDER_BUSY");
  pending++;
  const task=tail.then(async()=>{
   let response;
   const headers={Authorization:"Bearer "+token,"Notion-Version":version,Accept:"application/json"};
   try{response=await fetcher("https://api.notion.com/v1/"+path,{method:"GET",headers,redirect:"error",signal:AbortSignal.timeout(timeoutMs)});}
   catch{reject("LESSON_PROVIDER_UNAVAILABLE");}
   if(response.status===429)reject("LESSON_RATE_LIMITED");
   if([401,403,404].includes(response.status))reject("LESSON_SOURCE_UNAVAILABLE");
   if(!response.ok)reject("LESSON_PROVIDER_UNAVAILABLE");
   let bytes;
   try{bytes=await readBytes(response,maxJsonBytes);}catch{reject("LESSON_INVALID_PROVIDER_RESPONSE");}
   try{return JSON.parse(new TextDecoder().decode(bytes));}catch{reject("LESSON_INVALID_PROVIDER_RESPONSE");}
  });
  tail=task.catch(()=>{}).finally(()=>{pending--;});
  return task;
 };
 return {
  page(id){if(!isId(id))reject("LESSON_REFERENCE_INVALID");return request("pages/"+id);},
  children(id,cursor){if(!isId(id)||cursor!==undefined&&(typeof cursor!=="string"||cursor.length>512))reject("LESSON_REFERENCE_INVALID");
   const q=new URLSearchParams({page_size:"100"});if(cursor)q.set("start_cursor",cursor);return request("blocks/"+id+"/children?"+q);}
 };
}

async function readBytes(response,limit){
 const declared=response.headers.get("content-length");
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>limit))reject("LESSON_SIZE_LIMIT");
 if(!response.body)reject("LESSON_SOURCE_UNAVAILABLE");
 const reader=response.body.getReader();const parts=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();reject("LESSON_SIZE_LIMIT");}parts.push(value);}}
 finally{reader.releaseLock();}
 const result=new Uint8Array(size);let offset=0;for(const p of parts){result.set(p,offset);offset+=p.byteLength;}return result;
}

const types=new Set(["image/png","image/jpeg","image/gif","image/webp","application/pdf"]);
const assetTypes=new Set(["image","file","pdf"]);
const noStore={"cache-control":"private, no-store","x-content-type-options":"nosniff"};
function safeMediaUrl(block,hosts){
 if(!assetTypes.has(block?.type))return null;
 const value=block[block.type];if(value?.type!=="file"||typeof value.file?.url!=="string")return null;
 try{const u=new URL(value.file.url);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&!u.hash&&hosts.has(u.hostname)?u.href:null;}catch{return null;}
}
function stripUnavailableMedia(blocks,media){
 for(const b of blocks){if(b.mediaPath&&!media.has(b.id))delete b.mediaPath;
  if(b.children)stripUnavailableMedia(b.children,media);
  if(b.columns)for(const c of b.columns)stripUnavailableMedia(c.children,media);
 }
}

// Per-instance bounded in-memory cache: fresh ACL/mapping on each hit; no stale fallback;
// signed provider URLs retained only inside a fresh media request, never in cache or response.
export function createMissionLessonService({authorize,client,allowedMediaHosts=[],fetchMedia=fetch,ttlMs=15000,maxEntries=32,maxMediaBytes=8388608,clock=Date.now}={}){
 if(typeof authorize!=="function"||!client||!Number.isSafeInteger(ttlMs)||ttlMs<0||ttlMs>30000||!Number.isSafeInteger(maxEntries)||maxEntries<1||maxEntries>128)reject("LESSON_NOT_CONFIGURED");
 const hosts=new Set(allowedMediaHosts);
 if([...hosts].some(h=>typeof h!=="string"||!(/^[a-z0-9.-]+$/.test(h))||!h.includes(".")||/^[\d.]+$/.test(h)))reject("LESSON_NOT_CONFIGURED");
 const cache=new Map();
 const key=(g,c)=>JSON.stringify([c.principal.userId,c.principal.staffMemberId,c.scope.centerId,c.scope.studentId,c.scope.runningClassId,c.scope.localDate,c.scope.teachingContextKey,c.assignmentId,g.missionId,g.reference,g.revision,g.assignmentVersion]);
 async function requireGrant(ctx){
  const g=await authorize(ctx);if(!g||g.admitted!==true||g.missionId!==ctx.missionId||!isId(g.reference)||typeof g.revision!=="string")reject("LESSON_FORBIDDEN");return g;
 }
 async function recheck(ctx,g){if(!sameGrant(g,await requireGrant(ctx)))reject("LESSON_AUTHORITY_CHANGED");}
 async function fresh(ctx,g){
  const media=new Map(),seenIds=new Set();
  const bounded={page:id=>client.page(id),children:async(id,cursor)=>{
   const r=await client.children(id,cursor);
   for(const row of r?.results??[]){if(seenIds.has(row.id))reject("LESSON_INVALID_PROVIDER_RESPONSE");seenIds.add(row.id);
    const url=safeMediaUrl(row,hosts);if(url)media.set(row.id,url);}
   return r;
  }};
  const read=createPrivateLessonReader({authorizeMission:async()=>g,client:bounded});
  const doc=await read(ctx);stripUnavailableMedia(doc.blocks,media);await recheck(ctx,g);return {doc,media};
 }
 return {
  async read(ctx){
   const grant=await requireGrant(ctx),k=key(grant,ctx),now=clock();
   for(const [id,item] of cache)if(item.expires<=now)cache.delete(id);
   const prior=cache.get(k);
   if(prior){await recheck(ctx,grant);return {document:safeClone(prior.doc),headers:{...noStore}};}
   const {doc}=await fresh(ctx,grant);
   if(ttlMs){while(cache.size>=maxEntries)cache.delete(cache.keys().next().value);
    cache.set(k,{doc:safeClone(doc),expires:clock()+ttlMs});}
   return {document:doc,headers:{...noStore}};
  },
  async media(ctx,blockId){
   if(!isId(blockId))reject("LESSON_MEDIA_UNAVAILABLE");
   const grant=await requireGrant(ctx);
   const {media}=await fresh(ctx,grant);const url=media.get(blockId);
   if(!url)reject("LESSON_MEDIA_UNAVAILABLE");
   let res;try{res=await fetchMedia(url,{method:"GET",redirect:"error",signal:AbortSignal.timeout(8000)});}catch{reject("LESSON_MEDIA_UNAVAILABLE");}
   if(!res.ok)reject("LESSON_MEDIA_UNAVAILABLE");
   const contentType=(res.headers.get("content-type")??"").split(";")[0].trim().toLowerCase();
   if(!types.has(contentType))reject("LESSON_MEDIA_UNAVAILABLE");
   const bytes=await readBytes(res,maxMediaBytes);
   // Validate basic binary signature, no HTML/SVG, no provider redirect or credentials.
   const signature={ "image/png":b=>b.length>=8&&[137,80,78,71,13,10,26,10].every((v,i)=>b[i]===v),
    "image/jpeg":b=>b[0]===255&&b[1]===216&&b[2]===255,"image/gif":b=>["GIF87a","GIF89a"].includes(new TextDecoder().decode(b.slice(0,6))),
    "image/webp":b=>new TextDecoder().decode(b.slice(0,4))==="RIFF"&&new TextDecoder().decode(b.slice(8,12))==="WEBP",
    "application/pdf":b=>new TextDecoder().decode(b.slice(0,5))==="%PDF-"};
   if(!signature[contentType](bytes))reject("LESSON_MEDIA_UNAVAILABLE");
   await recheck(ctx,grant);
   return {bytes,headers:{...noStore,"content-type":contentType,"content-disposition":contentType==="application/pdf"?"attachment":"inline","content-security-policy":"default-src 'none'; sandbox"}};
  },
 };
}

// BO intent: dedicated field-only command. The Core owning catalog transport
// must supply the actual narrow ACL and atomic version+audit+idempotency writer;
// do not delegate to generic Mission MANAGE or accept other editable properties.
export function createMissionLessonMappingCommand({authorizeMappingEdit,writeMappingAtomic,allowedRoots}={}){
 const roots=new Set(allowedRoots);
 if(!roots.size||[...roots].some(x=>!isId(x))||typeof authorizeMappingEdit!=="function"||typeof writeMappingAtomic!=="function")reject("LESSON_NOT_CONFIGURED");
 return async function update(ctx,input){
  if(!ctx?.principal||ctx.principal.surface!=="BO"||!isId(ctx.principal.userId)||!isId(ctx.principal.staffMemberId)||!isId(ctx.centerId)||!isId(ctx.missionId))reject("LESSON_FORBIDDEN");
  if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).some(k=>!["reference","expectedVersion","idempotencyKeyHash","requestFingerprint"].includes(k))||
   !Object.hasOwn(input,"reference")||!Number.isSafeInteger(input.expectedVersion)||input.expectedVersion<1||
   !/^[0-9a-f]{64}$/i.test(input.idempotencyKeyHash??"")||!/^[0-9a-f]{64}$/i.test(input.requestFingerprint??""))reject("LESSON_MAPPING_INVALID");
  if(await authorizeMappingEdit(ctx.principal,ctx.centerId,ctx.missionId)!==true)reject("LESSON_FORBIDDEN");
  // Unlink is explicit null; an empty or arbitrary URL never becomes admitted.
  const reference=input.reference===null?null:parseNotionReference(input.reference);
  if(input.reference!==null&&(!reference||!roots.has(reference)))reject("LESSON_REFERENCE_INVALID");
  const result=await writeMappingAtomic({ctx,missionId:ctx.missionId,reference,expectedVersion:input.expectedVersion,idempotencyKeyHash:input.idempotencyKeyHash,requestFingerprint:input.requestFingerprint});
  if(!result||result.missionId!==ctx.missionId||result.reference!==reference||!Number.isSafeInteger(result.version)||result.version!==input.expectedVersion+1||result.auditVerified!==true)reject("LESSON_MAPPING_COMMIT_UNVERIFIED");
  return {missionId:result.missionId,reference:result.reference,version:result.version};
 };
}
