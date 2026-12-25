/** PAP-2998. Only accepts server-resolved assignment grants and private object storage. */
import type {NormalizedBlock,NormalizedLesson} from './notion-private-reader';

type Pin = {missionId:string;code:string;version:number;revision:number;sha256:string};
type Admission = Pin & {title:string;assignmentId:string;assignmentVersion:number;admitted:true};
type Section = {heading:string;markdown:string;checklist:string[]};
type Content = Omit<Pin,'sha256'> & {schema:'pino.lesson/1';sections:Section[]};
type PrivateBucket = Pick<R2Bucket,'get'|'put'>;
const limit=256*1024;
function check(ok:unknown):asserts ok {
  if(!ok) throw new Error('LESSON_UNAVAILABLE');
}
function positive(n:number){return Number.isSafeInteger(n)&&n>0;}
function objectKey(pin:Pin){
  check(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(pin.missionId)
    && /^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(pin.code)
    && positive(pin.version)&&positive(pin.revision)&&/^[a-f0-9]{64}$/.test(pin.sha256));
  return ['lessons','v1',pin.missionId,pin.version,pin.revision,pin.sha256+'.json'].join('/');
}
async function decode(raw:string,pin:Pin):Promise<Content>{
  const bytes=new TextEncoder().encode(raw);
  check(bytes.length<=limit);
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  check(Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')===pin.sha256);
  const doc=JSON.parse(raw) as Content;
  check(doc.schema==='pino.lesson/1' && doc.missionId===pin.missionId && doc.code===pin.code
    && doc.version===pin.version && doc.revision===pin.revision && Array.isArray(doc.sections)
    && doc.sections.length===8 && new Set(doc.sections.map(s=>s.heading)).size===8);
  for(const s of doc.sections){
    check(typeof s.heading==='string' && s.heading.trim() && s.heading.length<=200
      && typeof s.markdown==='string' && Array.isArray(s.checklist));
    const list=s.markdown.split('\n').map(t=>t.trim()).filter(t=>t.startsWith('- [ ]')).map(t=>t.slice(5).trim());
    check(JSON.stringify(list)===JSON.stringify(s.checklist));
  }
  return doc;
}
async function load(bucket:Pick<PrivateBucket,'get'>,pin:Pin){
  const object=await bucket.get(objectKey(pin));
  check(object && object.size<=limit);
  return decode(await object.text(),pin);
}
// Internal importer only. No pointer activation, assignment or grant mutation.
export async function stageLesson(bucket:PrivateBucket,pin:Pin,raw:string){
  const key=objectKey(pin);
  await decode(raw,pin);
  const created=await bucket.put(key,raw,{onlyIf:{etagDoesNotMatch:'*'},
    httpMetadata:{contentType:'application/json',cacheControl:'private, no-store'}});
  await load(bucket,pin);
  return {key,created:created!==null,sha256:pin.sha256};
}
export async function readNativeLesson(bucket:Pick<PrivateBucket,'get'>,authorize:()=>Promise<Admission|null>):Promise<NormalizedLesson>{
  const grant=await authorize();
  check(grant?.admitted===true && grant.assignmentId && positive(grant.assignmentVersion));
  const pin={...grant};
  const doc=await load(bucket,pin);
  const blocks:NormalizedBlock[]=[];
  const add=(type:string,text:string,extra:Partial<NormalizedBlock>={})=>{
    check(blocks.length<1000);
    blocks.push({id:'lesson-'+blocks.length,type,text:[{text}],...extra});
  };
  for(const section of doc.sections){
    add('heading',section.heading,{level:2});
    for(const line of section.markdown.split('\n')){
      const t=line.trim();
      if(t.startsWith('- [ ]')) add('todo',t.slice(5).trim(),{checked:false});
      else if(t.startsWith('- ')) add('bullet',t.slice(2));
      else if(t) add('paragraph',t);
    }
  }
  const current=await authorize();
  check(current?.admitted===true && current.assignmentId===pin.assignmentId
    && current.assignmentVersion===pin.assignmentVersion && current.code===pin.code
    && current.title===pin.title && objectKey(current)===objectKey(pin));
  return {title:pin.title,blocks};
}
