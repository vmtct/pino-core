// PAP-3063. Read-only decision over trusted Core facts. No billing or lifecycle writes.
type Scope = { studentId:string; centerId:string }
type Snapshot = Scope & {
 id:string; version:number; pathId:string; weekly:number; starts:string; ends:string
 sharedBill:boolean; granted:number; active:boolean
}
type Placement = { classId:string; pathId:string; centerId:string; weekday:number
 startMinute:number; endMinute:number; opens:number; closes:number; available:boolean }
type Request = Scope & { reason:string; sourceId:string; pathId:string; weekly:number } & (
 | { kind:'history'; starts:string; ends:string }
 | { kind:'path'|'cadence'; id:string; version:number }
)
type Facts = { today:string; globalCorrection:boolean; founder:boolean; staging:boolean
 sourceUsed:boolean; overlapping:boolean; current:Snapshot|null; placements:Placement[] }
function date(value:string) {
 return /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString().slice(0,10)===value
}
export function previewCorrection(r:Request,f:Facts){
 const stop=(reason:string)=>({allowed:false as const,reason})
 if(!f.staging||!f.founder||!f.globalCorrection)return stop('ACCESS')
 if(!date(f.today)||![r.reason,r.sourceId,r.studentId,r.centerId,r.pathId].every(v=>typeof v==='string'&&v.trim())
   ||!Number.isInteger(r.weekly)||r.weekly<1||r.weekly>7)return stop('INPUT')
 if(f.sourceUsed)return stop('DUPLICATE')
 if(r.kind==='history'){
  if(!date(r.starts)||!date(r.ends)||r.starts>r.ends||r.ends>f.today)return stop('NOT_HISTORY')
  if(f.current||f.overlapping)return stop('OVERLAP')
  return {allowed:true as const,action:'RECORD_HISTORY' as const,activate:false,bill:false}
 }
 const s=f.current
 if(!s||s.studentId!==r.studentId||s.centerId!==r.centerId||s.id!==r.id)return stop('SUBJECT')
 if(s.version!==r.version)return stop('STALE')
 if(!s.active||!date(s.starts)||!date(s.ends)||s.starts>f.today||s.ends<f.today)return stop('INACTIVE')
 if(s.sharedBill||s.granted!==0||f.overlapping)return stop('RIGHTS_REVIEW')
 if(r.kind==='path'?r.pathId===s.pathId||s.weekly!==r.weekly:
    r.kind!=='cadence'||r.pathId!==s.pathId||s.weekly===r.weekly)return stop('SCOPE')
 const p=f.placements
 if(p.length!==r.weekly||new Set(p.map(x=>x.classId)).size!==r.weekly||
    new Set(p.map(x=>x.weekday)).size!==r.weekly)return stop('COUNT')
 for(const x of p){
  if(!x.classId||x.pathId!==r.pathId||x.centerId!==s.centerId||!x.available||
    ![x.opens,x.closes,x.startMinute,x.endMinute,x.weekday].every(Number.isInteger)
    ||x.weekday<1||x.weekday>7||x.opens<0||x.closes>1440||x.startMinute<x.opens||
    x.endMinute>x.closes||x.startMinute>=x.endMinute)return stop('PLACEMENT')
 }
 return {allowed:true as const,action:'REVIEW_REPLACEMENT' as const,originalId:s.id,
  expectedVersion:s.version,bill:false,activate:false}
}
