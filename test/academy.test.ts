import {describe,it,expect} from 'vitest';
import {courses,apply,initial,project,expire} from '../src/modules/workforce/application/academy-engine';
describe('PAP-3002 Staff Academy',()=>{
 it('keeps the exact PTS scope',()=>{expect(courses.map(c=>c.slides.length)).toEqual([88,118,83]);expect(courses.flatMap(c=>c.slides).filter(x=>x.ask)).toHaveLength(2)});
 for(const c of courses)it(c.code+' observes dwell, mastery, critical items and expiry',()=>{
  const s=initial(1);
  let t=1;
  expect(()=>apply(c,s,{action:'start'},t)).toThrow();
  expect(()=>apply(c,s,{action:'next'},t)).toThrow();
  for(const f of c.slides){
   if(f.practice){
    expect(()=>apply(c,s,{action:'next'},t)).toThrow();
    const first=project(c,s,0,t).slide!;
    expect(first.body).toBe(f.practice[0]!.prompt);
    const wrong=first.choices.findIndex(x=>x!==f.practice[0]!.answer);
    apply(c,s,{action:'practice',choice:wrong},t);
    expect(s.correct).toBe(false);
    const second=project(c,s,0,t).slide!;
    apply(c,s,{action:'practice',choice:second.choices.indexOf(f.practice[1]!.answer)},t);
   }
   t+=3001;apply(c,s,{action:'next'},t);
  }
  for(const miss of [true,false]){
   apply(c,s,{action:'start'},t);
   const e=s.exam!;
   for(const [i,j] of e.order.entries()){
    const correct=e.choices[i]!.indexOf(Number(c.questions[j]![2]));
    apply(c,s,{action:'answer',examId:e.id,index:i,choice:miss&&j===c.critical[0]?(correct+1)%3:correct},t);
   }
   apply(c,s,{action:'submit',examId:e.id,score:999},t);
   expect(s.results.at(-1)?.passed).toBe(!miss);
   expect(s.results.at(-1)?.score).toBe(miss?90:100);
  }
  apply(c,s,{action:'start'},t);
  expect(expire(c,s,t+c.testMinutes*60000)).toBe(true);
  expect(s.results.at(-1)?.score).toBe(0);
 });
});
