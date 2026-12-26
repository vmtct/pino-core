// PAP-3063. Separate namespace from publication. One append per revision.
export interface LessonDraft {
 missionCode:string; lessonCode:string; sourceRevision:number; expectedRevision:number
 sections:{heading:string;markdown:string}[]
}
const headings=['Checklist nhiệm vụ','Mở rộng','Mục tiêu','Yêu cầu nhiệm vụ','Chuẩn bị','Hướng dẫn','Nghiệm thu','Nguồn học thuật và lưu ý triển khai']
export function draftKey(scope:string,code:string,revision:number){
 if(scope!=='staging'||!valid(code)||!Number.isSafeInteger(revision)||revision<1)throw Error('DRAFT_KEY')
 return 'drafts/staging/v1/'+code+'/'+revision+'.json'
}
function valid(code:string){return typeof code==='string'&&/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(code)}
export function prepareLessonDraft(input:LessonDraft,current:number,actor:string,scope:string){
 if(!actor||!valid(input.missionCode)||!(valid(input.lessonCode)||input.lessonCode==='LESSON:'+input.missionCode)||!Number.isSafeInteger(input.sourceRevision)
  ||input.sourceRevision<1||!Number.isSafeInteger(current)||current<0||current!==input.expectedRevision)
  throw Error('DRAFT_VERSION')
 if(!Array.isArray(input.sections)||input.sections.length!==headings.length)throw Error('DRAFT_STRUCTURE')
 const sections=headings.map((heading,i)=>{
  const item=input.sections[i]
  if(!item||item.heading!==heading||typeof item.markdown!=='string'||!item.markdown.trim()
   ||(i===0&&!/^- \[ \] \S/m.test(item.markdown)))throw Error('DRAFT_SECTION')
  return {heading,markdown:item.markdown}
 })
 const key=draftKey(scope,input.missionCode,current+1)
 const body=JSON.stringify({missionCode:input.missionCode,lessonCode:input.lessonCode,revision:current+1,
  sourceRevision:input.sourceRevision,actor,sections})
 if(new TextEncoder().encode(body).length>250000)throw Error('DRAFT_SIZE')
 return {key,body}
}

export async function appendDraft(bucket:Pick<R2Bucket,'get'|'put'>,input:LessonDraft,actor:string,scope:string){
 const current=input.expectedRevision
 const {key,body}=prepareLessonDraft(input,current,actor,scope)
 if(current>0){
  const prior=await bucket.get(draftKey(scope,input.missionCode,current))
  if(!prior)throw Error('DRAFT_CONFLICT')
  const previous=await prior.json<{lessonCode:string;sourceRevision:number}>()
  if(previous.lessonCode!==input.lessonCode||previous.sourceRevision>=input.sourceRevision)throw Error('DRAFT_CONFLICT')
 }
 const saved=await bucket.put(key,body,{onlyIf:{etagDoesNotMatch:'*'},httpMetadata:{contentType:'application/json'}})
 if(!saved){
  const existing=await bucket.get(key)
  if(!existing||await existing.text()!==body)throw Error('DRAFT_CONFLICT')
 }
 return {revision:current+1,missionCode:input.missionCode,replayed:!saved}
}
