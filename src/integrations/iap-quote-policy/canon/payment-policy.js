import {COMMERCIAL_VERSION,commonInstallments,commonPricing} from './commercial-policy.mjs';
// PAP-2630: course-count eligibility, payment-option pricing and calendar dates.
export function todayICT(now=new Date()){const p=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);const part=k=>p.find(x=>x.type===k).value;return part('year')+'-'+part('month')+'-'+part('day')}
export function validDate(value){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'1900-01-01'||value>'9999-12-31')return false;const d=new Date(value+'T00:00:00Z');return !isNaN(d.getTime())&&d.toISOString().slice(0,10)===value}
export function addDays(value,n){if(!validDate(value)||!Number.isInteger(n))throw Error('Invalid date');const d=new Date(value+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+n);const result=d.toISOString().slice(0,10);if(!validDate(result))throw Error('Due date outside range');return result}
export function formatDue(value){if(!validDate(value))throw Error('Invalid due date');return value.slice(8,10)+'/'+value.slice(5,7)+'/'+value.slice(0,4)}
export function eligiblePlans(plans,position){const length=Math.max(4,...plans.map(p=>p.pathLength??4));if(!Number.isInteger(position)||position<1||position>length)throw Error('Invalid course position');return plans.filter(p=>[1,2,4].includes(p.count)&&p.count<=((p.pathLength??4)+1-position))}
export function installmentChoices(plan){return commonInstallments(plan)}
export const PRICING_VERSION=COMMERCIAL_VERSION;
export function pricing(plan,count,early=false){return commonPricing(plan,count,early)}
export function schedule(plan,position,firstDue,count,early=false){if(!eligiblePlans([plan],position).length||!validDate(firstDue))throw Error('Invalid payment selection');const {price}=pricing(plan,count,early),base=Math.floor(price/count),courseSpan=plan.count/count;return Array.from({length:count},(_,i)=>({number:i+1,due:addDays(firstDue,i*30),amount:i===count-1?price-base*(count-1):base,courseFrom:position+i*courseSpan,courseTo:position+(i+1)*courseSpan-1}))}
export function transferMemo(quoteId,plan,count,number){if(!/^Q-[0-9]+$/.test(quoteId)||!installmentChoices(plan).includes(count)||!Number.isInteger(number)||number<1||number>count)throw Error('Invalid transfer reference');return 'PINO '+quoteId.replace('-','')+' '+plan.count+'K '+count+'D D'+number}

// PAP-2655: date-only synthetic promotion evaluation; no real activation.
export function earlyRenewalState(eligible,deadline,asOf){if(eligible!==true)return "disabled";if(!validDate(deadline)||!validDate(asOf))return "invalid";return asOf>deadline?"expired":asOf===deadline?"last-day":"active"}
export function earlyRenewalApplies(state){return state==="active"||state==="last-day"}
