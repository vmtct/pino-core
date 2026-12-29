import { pricing, eligiblePlans, installmentChoices, validDate, addDays, earlyRenewalState, earlyRenewalApplies, PRICING_VERSION } from './payment-policy.js';

import {COMMERCIAL_VERSION,PROGRAMS,FAMILY_BPS,programPlans,programPath} from './commercial-policy.mjs';
import catalogue from './family-catalogue.mjs';
export const FAMILY_VERSION=COMMERCIAL_VERSION+'-family';
function invariant(ok,msg){if(!ok)throw new Error(msg)}
function split(amount,n){const base=Math.floor(amount/n);return Array.from({length:n},(_,i)=>i===n-1?amount-base*(n-1):base)}
function learnerPrice(l,n,asOf,firstDue){
  invariant(l&&typeof l.id==='string'&&l.id.trim().length>0,'Invalid learner ID');
  invariant(Object.hasOwn(PROGRAMS,l.program),'Commercial terms unavailable');
  const length=l.program==='PH'?8:4;
  invariant(Array.isArray(l.courseIds)&&l.courseIds.length===length&&l.courseIds.every(x=>typeof x==='string'&&x.trim())&&new Set(l.courseIds).size===length,'Invalid path');
  if(l.program!=='AC'){const candidates=[...new Set(catalogue.filter(c=>c.program===programPath(l.program)).map(c=>c.groupId))];invariant(candidates.some(id=>catalogue.filter(c=>c.groupId===id).sort((a,b)=>a.position-b.position).map(c=>c.id).join('|')===l.courseIds.join('|')),'Unregistered programme path')}
  invariant(typeof l.earlyRenewal==='boolean','Invalid early eligibility');
  const state=earlyRenewalState(l.earlyRenewal,l.earlyRenewalDeadline,asOf);
  invariant(state!=='invalid','Missing or invalid renewal deadline');
  const benefit=l.benefit??'standard';
  const plan=programPlans(l.program,length).find(p=>p.count===l.courseCount&&p.benefit===benefit);
  invariant(!!plan&&eligiblePlans([plan],l.position).length>0&&installmentChoices(plan).includes(l.installments),'Invalid package');
  const early=earlyRenewalApplies(state);
  const base=pricing(plan,l.installments,early);
  const familyBps=FAMILY_BPS[n], net=Math.round(base.price*(10000-familyBps)/10000);
  const selected=l.courseIds.slice(l.position-1,l.position-1+plan.count);
  const span=plan.count/l.installments;
  const installments=split(net,l.installments).map((amount,i)=>{
    const ids=selected.slice(i*span,(i+1)*span);
    return {number:i+1,due:addDays(firstDue,i*30),amount,courseIds:ids,courseAllocations:split(amount,ids.length).map((amount,j)=>({courseId:ids[j],amount}))}
  });
  return {learnerId:l.id,program:l.program,benefit:plan.benefit,benefitStatus:'HOLD',courseCount:plan.count,installments:l.installments,earlyRenewalState:state,earlyRenewalApplied:plan.count===1&&early,earlyRenewalDeadline:l.earlyRenewal?l.earlyRenewalDeadline:null,baseDiscount:base.discount,listPrice:base.listPrice,basePrice:base.price,baseSavings:base.savings,familyBps,familySavings:base.price-net,net,courseIds:selected,schedule:installments};
}
export function familyQuote({learners,firstDue,asOf}){
  invariant(Array.isArray(learners)&&Object.hasOwn(FAMILY_BPS,learners.length),'Expected 1-3 learners');
  invariant(validDate(firstDue)&&firstDue<='9999-10-02'&&validDate(asOf),'Invalid quote dates');
  invariant(new Set(learners.map(l=>l?.id)).size===learners.length,'Duplicate learner ID');
  const lines=learners.map(l=>learnerPrice(l,learners.length,asOf,firstDue));
  const total=k=>lines.reduce((s,l)=>s+l[k],0);
  const schedule=Array.from({length:Math.max(...lines.map(l=>l.installments))},(_,i)=>{
    const allocations=lines.filter(l=>l.schedule[i]).map(l=>({learnerId:l.learnerId,...l.schedule[i]}));
    return {number:i+1,due:addDays(firstDue,i*30),amount:allocations.reduce((s,l)=>s+l.amount,0),allocations}
  });
  return {version:FAMILY_VERSION,baseVersion:PRICING_VERSION,asOf,firstDue,learnerCount:lines.length,familyBps:FAMILY_BPS[lines.length],listPrice:total('listPrice'),basePrice:total('basePrice'),baseSavings:total('baseSavings'),familySavings:total('familySavings'),total:total('net'),learners:lines,schedule};
}
export function familyMemo(quoteId,quote,number){
  invariant(/^Q-[0-9]+$/.test(quoteId)&&quote.version===FAMILY_VERSION&&Number.isInteger(number)&&quote.schedule.some(x=>x.number===number),'Invalid reference');
  return 'PINO '+quoteId.replace('-','')+' F'+quote.learnerCount+' D'+number;
}
