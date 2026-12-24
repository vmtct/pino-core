// PAP-3002. Convert a reviewed local PTS export into a versioned Core-only snapshot.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const raw=fs.readFileSync(process.argv[2]);
const source=JSON.parse(raw);
assert.equal(source.schema,'pino.training.studio.v1');
assert.deepEqual(source.entries.map(e=>e.data.code).sort(),['AC-00','ACJ-01','PHJ-01']);
assert.equal(source.publish,false);
const version=createHash('sha256').update(raw).digest('hex');
if(version!==process.argv[3]) throw Error('Export digest mismatch');
function split(text){
 const out=[];
 for(const para of text.trim().split(/\n\s*\n/u)){
  const words=para.trim().split(/\s+/u).filter(Boolean);
  for(let i=0;i<words.length;){
   let end=i,last=-1,len=0;
   while(end<words.length&&(!len||len+1+words[end].length<=240)){
    len+=(len?1:0)+words[end].length;
    if(/[.!?…;]["”’)]?$/u.test(words[end++]))last=end;
   }
   if(end<words.length&&last>i&&words.slice(i,last).join(' ').length>=85)end=last;
   out.push(words.slice(i,end).join(' '));i=end;
  }
 }
 return out;
}
const modules=source.entries.map(({data:m})=>{
 assert.deepEqual(source.checks[m.code],[]);
 assert(m.questions.length===10&&m.testMinutes>0&&m.passingScore>0&&m.passingScore<=100);
 assert(m.critical.every(k=>m.questions[k]));
 for(const [prompt,options,k] of m.questions)assert(options.length===3&&prompt&&options[k]&&new Set(options).size===options.length);
 const slides=[];
 for(const l of m.lessons){
  assert(!l.attachment&&!l.media,'External media requires separate review');
  const rows=[];
  const add=(id,title,body,kind='read',practice=null,media=null)=>rows.push({lesson:l.id,id:l.id+'/'+id,title,body,kind,practice,media,ask:l.questionSlides?.includes(id)??false});
  split(l.body).forEach((body,i)=>add('body:'+i,l.title,body));
  for(const [d,x] of (l.details||[]).entries()){
   let group='',n=0;
   function flush(){if(group)add('detail:'+d+':'+n,x.title,group,'read',null,n===0?x.media??null:null);group='';n++}
   for(const piece of [x.summary,...x.items].flatMap(split)){
    if(group&&group.length+1+piece.length>240)flush();
    group+=(group?'\n':'')+piece;
   }
   flush();
  }
  assert(m.practice[l.id]?.length);
  for(const g of m.practice[l.id]){
   assert(g.variants.length&&g.variants.every(v=>v.answer&&v.prompt&&v.distractors.length&&!v.distractors.includes(v.answer)));
   add('practice:'+g.id+':0',g.topic,g.explanation,'practice',g.variants);
  }
  split(l.takeaway).forEach((body,i)=>add('recap:'+i,'Ghi nhớ',body,'recap'));
  add('masteryResult:0',l.title,'Bạn đã hoàn thành phần luyện tập của bài này.','summary');
  assert((l.questionSlides??[]).every(id=>rows.some(x=>x.id===l.id+'/'+id)));
  slides.push(...rows);
 }
 assert.equal(new Set(slides.map(s=>s.id)).size,slides.length);
 return {code:m.code,title:m.title,summary:m.summary,testMinutes:m.testMinutes,passingScore:m.passingScore,critical:m.critical,questions:m.questions,slides};
});
console.log(version,modules.map(m=>[m.code,m.slides.length,m.slides.filter(s=>s.ask).length]));
fs.writeFileSync('src/modules/workforce/application/academy-content.json',JSON.stringify({version,modules},null,2)+'\n');
