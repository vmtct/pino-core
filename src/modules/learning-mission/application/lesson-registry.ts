import {stageLesson} from './native-lesson-content';
import {isCanonicalId} from '../../../platform/ids/canonical-id';

export type LessonPin = {missionId:string;code:string;version:number;revision:number;sha256:string};
type Entry = LessonPin & {publishedBy:string;publishedAt:string};
type Bucket = Pick<R2Bucket,'get'|'put'>;
const key='lessons/registry/v1.json';
const maxBytes=2*1024*1024;
const positive=(n:number)=>Number.isSafeInteger(n)&&n>0;
function valid(p:LessonPin){
 return typeof p?.missionId==='string'&&isCanonicalId(p.missionId)&&typeof p.code==='string'&&/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(p.code)
  &&positive(p.version)&&positive(p.revision)&&typeof p.sha256==='string'&&/^[a-f0-9]{64}$/.test(p.sha256);
}
export async function lessonRegistry(bucket:Pick<Bucket,'get'>){
 const obj=await bucket.get(key);
 const entries=new Map<string,Entry>();
 if(!obj)return {entries,etag:null};
 if(obj.size>maxBytes||!obj.etag)throw Error('INVALID_REGISTRY');
 const data=await obj.json<{schema:string;entries:Entry[]}>();
 if(data?.schema!=='pino.lesson-registry/1'||!Array.isArray(data.entries))throw Error('INVALID_REGISTRY');
 for(const entry of data.entries){
  if(!valid(entry)||entries.has(entry.missionId))throw Error('INVALID_REGISTRY');
  entries.set(entry.missionId,entry);
 }
 return {entries,etag:obj.etag};
}

export class PublicationConflict extends Error {}
export class InvalidLesson extends Error {}
export async function publishLesson(bucket:Bucket,missionId:string,actor:string,input:Record<string,unknown>,
 checkMission:(p:LessonPin)=>Promise<boolean>){
 const {document,expectedRevision}=input;
 if(!document||typeof document!=='object'||Array.isArray(document)||typeof expectedRevision!=='number'
  ||!Number.isSafeInteger(expectedRevision)||expectedRevision<0||Object.keys(input).length!==2)throw new InvalidLesson();
 const sections=(document as {sections?:unknown}).sections;
 const headings=['Checklist nhiệm vụ','Mở rộng','Mục tiêu','Yêu cầu nhiệm vụ','Chuẩn bị','Hướng dẫn','Nghiệm thu','Nguồn học thuật và lưu ý triển khai'];
 if(!Array.isArray(sections)||sections.length!==8)throw new InvalidLesson();
 let blocks=0;
 for(const [index,section] of (sections as unknown[]).entries()){
  if(!section||typeof section!=='object'||!('heading' in section)||section.heading!==headings[index]
    ||!('markdown' in section)||typeof section.markdown!=='string'||!section.markdown.trim())throw new InvalidLesson();
  blocks+=1+section.markdown.split('\n').filter(line=>line.trim()).length;
  if(blocks>1000)throw new InvalidLesson();
 }
 const raw=JSON.stringify(document),bytes=new TextEncoder().encode(raw);
 if(bytes.length>262144)throw new InvalidLesson();
 const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
 const d=document as LessonPin;
 const pin={missionId,code:d.code,version:d.version,revision:d.revision,sha256};
 if(!valid(pin)||d.missionId!==missionId||pin.revision!==expectedRevision+1)throw new InvalidLesson();
 const {entries,etag}=await lessonRegistry(bucket);
 const previous=entries.get(missionId);
 if(!await checkMission(pin))throw new PublicationConflict();
 if(previous?.sha256===sha256){await stageLesson(bucket,pin,raw);return pin;}
 if((previous?.revision??0)!==expectedRevision)throw new PublicationConflict();
 try{await stageLesson(bucket,pin,raw)}catch(err){
  if(err instanceof SyntaxError||err instanceof TypeError||err instanceof Error&&err.message==='LESSON_UNAVAILABLE')throw new InvalidLesson();
  throw err;
 }
 entries.set(missionId,{...pin,publishedBy:actor,publishedAt:new Date().toISOString()});
 const value=JSON.stringify({schema:'pino.lesson-registry/1',entries:[...entries.values()]});
 if(new TextEncoder().encode(value).length>maxBytes)throw new InvalidLesson();
 if(!await checkMission(pin))throw new PublicationConflict();
 const result=await bucket.put(key,value,{onlyIf:etag?{etagMatches:etag}:{etagDoesNotMatch:'*'},
  httpMetadata:{contentType:'application/json',cacheControl:'private, no-store'}});
 if(!result)throw new PublicationConflict();
 return pin;
}
