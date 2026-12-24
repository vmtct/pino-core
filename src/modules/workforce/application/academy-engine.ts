import content from './academy-content.json';
export const revision=content.version;
export const courses=content.modules;
export type Course=typeof courses[number];
type Test={id:string;until:number;order:number[];choices:number[][];answers:(number|null)[]};
export type RecordState={
 pos:number;since:number;variant:number;correct:boolean;message:string;
 exam:Test|null;results:{id:string;score:number;passed:boolean;at:number}[];
 last?:string;
};
export function initial(now:number):RecordState{
 return {pos:0,since:now,variant:0,correct:false,message:'',exam:null,results:[]};
}
export class InvalidAction extends Error {}
function requireAction(ok:unknown,msg='Thao tác không hợp lệ.'):asserts ok{
 if(!ok)throw new InvalidAction(msg);
}
function order(n:number){
 const ids=Array.from({length:n},(_,i)=>i);
 for(let i=n-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[ids[i],ids[j]]=[ids[j]!,ids[i]!]}
 return ids;
}
function practice(c:Course,s:RecordState){
 const list=c.slides[s.pos]?.practice;
 if(!list?.length)return null;
 const x=list[s.variant%list.length]!;
 const options=[...x.distractors];
 const answer=(s.pos+s.variant)% (options.length+1);
 options.splice(answer,0,x.answer);
 return {prompt:x.prompt,options,answer};
}
function grade(c:Course,s:RecordState,now:number){
 const e=s.exam!;
 const right=e.order.map((index,i)=>e.answers[i]!==null&&e.choices[i]![e.answers[i]!]===c.questions[index]![2]);
 const score=Math.round(right.filter(Boolean).length*100/right.length);
 const passed=score>=c.passingScore&&c.critical.every(id=>right[e.order.indexOf(id)]);
 s.results=[...s.results.slice(-19),{id:e.id,score,passed,at:now}];s.exam=null;
}
export function expire(c:Course,s:RecordState,now:number){
 if(!s.exam||now<s.exam.until)return false;
 grade(c,s,now);return true;
}
export function apply(c:Course,s:RecordState,input:Record<string,unknown>,now:number){
 const slide=c.slides[s.pos],p=practice(c,s),v=input.choice;
 if(expire(c,s,now))return;
 switch(input.action){
 case 'begin':requireAction(!s.since);s.since=now;break;
 case 'practice':
  requireAction(p&&!s.correct&&typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<p.options.length);
  s.correct=v===p.answer;s.message=s.correct?'Chính xác. '+slide!.body:'Chưa đúng. '+slide!.body;
  if(!s.correct)s.variant++;
  break;
 case 'next':
  requireAction(slide&&s.since&&(!p||s.correct),'Hãy hoàn thành phần luyện tập.');
  requireAction(slide.kind!=='read'||now>=s.since+3000,'Vui lòng đọc hết thời gian.');
  s.pos++;s.since=now;s.variant=0;s.correct=false;s.message='';break;
 case 'start':
  requireAction(!slide&&!s.exam,'Cần học xong tất cả các bài.');
  s.exam={id:crypto.randomUUID(),until:now+c.testMinutes*60000,order:order(c.questions.length),choices:c.questions.map(()=>order(3)),answers:c.questions.map(()=>null)};
  break;
 case 'answer':{
  const e=s.exam,i=input.index;
  requireAction(e&&input.examId===e.id&&typeof i==='number'&&Number.isInteger(i)&&i>=0&&i<e.order.length&&typeof v==='number'&&[0,1,2].includes(v));
  e.answers[i]=v;break;
 }
 case 'submit':requireAction(s.exam&&input.examId===s.exam.id);grade(c,s,now);break;
 default:throw new InvalidAction('Không hỗ trợ thao tác này.');
 }
}
export function project(c:Course,s:RecordState,rev:number,now:number){
 const f=c.slides[s.pos],p=practice(c,s),e=s.exam;
 return {code:c.code,title:c.title,summary:c.summary,total:c.slides.length,pos:s.pos,rev,version:revision,
  testMinutes:c.testMinutes,passingScore:c.passingScore,started:!!s.since,
  slide:f?{id:f.id,kind:f.kind,title:f.title,body:p?p.prompt:f.body,ask:f.ask,media:f.media,
   choices:p?.options??[],correct:s.correct,message:s.message,wait:f.kind==='read'?Math.max(0,s.since+3000-now):0}:null,
  exam:e?{id:e.id,remaining:Math.max(0,e.until-now),answers:e.answers,questions:e.order.map((id,i)=>{
   const q=c.questions[id]!;return {prompt:q[0],choices:e.choices[i]!.map(j=>(q[1] as string[])[j])};
  })}:null,result:s.results.at(-1)??null};
}
