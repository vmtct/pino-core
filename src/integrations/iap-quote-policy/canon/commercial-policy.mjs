// Unified economic policy; Founder 11 Dec directive; demo only.
export const COMMERCIAL_VERSION='IAP-COMMON-20261211-v1';
export const PROGRAMS=Object.freeze({AC:'Artchitect',PH:'PianoHouse',LP:'Little Piner',LP_PLUS:'Little Piner Plus'});
export const FAMILY_BPS=Object.freeze({1:0,2:300,3:500});
const DISCOUNT=Object.freeze({1:Object.freeze({1:0}),2:Object.freeze({1:800,2:500}),4:Object.freeze({1:1200,2:800,4:500})});
export const BASE_UNIT=3900000,PLUS_UNIT=1500000;
export const isLP=p=>p==='LP'||p==='LP_PLUS';
export const programPath=p=>p==='LP_PLUS'?'LP':p;
export const programLabel=p=>PROGRAMS[p]||p;
export function programPlans(program,length=4){
 if(!Object.hasOwn(PROGRAMS,program)||!Number.isInteger(length)||length<1||length>8)throw Error('Invalid programme path');
 const plans=[1,2,4].map((count,i)=>({key:['single','duo','year'][i],program,count,sessions:count*24,listPrice:count*(BASE_UNIT+(program==='LP_PLUS'?PLUS_UNIT:0)),discountable:count*BASE_UNIT,pathLength:length,benefit:'standard'}));
 if(program==='PH')plans.push({...plans[2],key:'yearE1',benefit:'PH_YEAR_E1'});
 return plans;
}
export function commonInstallments(plan){
 if(!Object.hasOwn(DISCOUNT,plan.count))throw Error('Invalid bundle size');
 if(plan.benefit==='PH_YEAR_E1'){
  if(plan.program!=='PH'||plan.count!==4)throw Error('Invalid E1 alternative');
  return [1]
 }
 return Object.keys(DISCOUNT[plan.count]).map(Number)
}
export function commonPricing(plan,count,early=false){
 if(!commonInstallments(plan).includes(count)||!Number.isSafeInteger(plan.listPrice)||plan.listPrice<=0||typeof early!=='boolean')throw Error('Invalid pricing selection');
 const discountable=plan.discountable??plan.listPrice;
 if(!Number.isSafeInteger(discountable)||discountable<=0||discountable>plan.listPrice)throw Error('Invalid discount basis');
 const bps=plan.benefit==='PH_YEAR_E1'?0:plan.count===1?(early?500:0):DISCOUNT[plan.count][count];
 const savings=Math.round(discountable*bps/10000);
 return {listPrice:plan.listPrice,discount:bps/100,price:plan.listPrice-savings,savings};
}
export function benefitCopy(program,count,benefit='standard'){
 if(program==='PH'&&count===4)return benefit==='PH_YEAR_E1'?'Tặng đàn PINO E1 · Không giảm học phí gói':'Giảm học phí hoặc chọn đàn PINO E1';
 if(program==='AC'&&count===4)return 'Quà tặng họa cụ mỗi khóa';
 if(program==='LP'&&count===2)return 'Tặng 12 buổi Plus';
 if(program==='LP'&&count===4)return 'Tặng 48 buổi Plus';
 if(program==='LP_PLUS'&&count===2)return 'Voucher 50% giá đàn PINO E1';
 if(program==='LP_PLUS'&&count===4)return 'Tặng đàn PINO E1';
 return '';
}
