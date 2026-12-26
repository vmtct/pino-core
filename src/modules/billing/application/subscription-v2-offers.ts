import {monthOptions,quoteV2,sessionOptions} from '../../membership/domain/subscription-v2';
import {DomainError} from '../../../platform/errors/domain-error';
import {ErrorCode} from '../../../platform/errors/error-codes';

type Terms = Parameters<typeof quoteV2>[0];
type Row = { sessions:Terms['purchasedSessions']; validity_months:Terms['validityMonths'];
  revision:number; enabled:number; price_vnd:number };
const latest = 'SELECT * FROM subscription_v2_offers WHERE sessions=? AND validity_months=? ORDER BY revision DESC LIMIT 1';
function invalid():never{
  throw new DomainError({code:ErrorCode.InvalidInput,message:'Invalid V2 offer',category:'validation',httpStatus:400});
}
function conflict():never{
  throw new DomainError({code:ErrorCode.Conflict,message:'V2 offer changed or unavailable',category:'conflict',httpStatus:409});
}
function project(r:Row){
  return {purchasedSessions:r.sessions,validityMonths:r.validity_months,priceVnd:r.price_vnd,
    enabled:r.enabled===1,version:r.revision};
}
export async function listOffers(db:D1Database){
  const rows=await db.prepare('SELECT o.* FROM subscription_v2_offers o WHERE revision=(SELECT MAX(revision) FROM subscription_v2_offers WHERE sessions=o.sessions AND validity_months=o.validity_months)').all<Row>();
  return sessionOptions.flatMap(purchasedSessions=>monthOptions.map(validityMonths=>{
    const row=rows.results.find(r=>r.sessions===purchasedSessions&&r.validity_months===validityMonths);
    return row?project(row):{purchasedSessions,validityMonths,priceVnd:null,version:0,enabled:false};
  }));
}
export async function saveOffer(db:D1Database,actor:string,raw:unknown){
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Object.keys(raw).sort().join(',')!=='enabled,expectedVersion,priceVnd,purchasedSessions,validityMonths')invalid();
  const {purchasedSessions:s,validityMonths:m,priceVnd:price,enabled,expectedVersion:v}=raw as Terms & {expectedVersion:number};
  if(!sessionOptions.includes(s)||!monthOptions.includes(m)||!Number.isSafeInteger(price)||price<=0||
     typeof enabled!=='boolean'||!Number.isSafeInteger(v)||v<0||v>=Number.MAX_SAFE_INTEGER)invalid();
  const row=await db.prepare(`INSERT INTO subscription_v2_offers
    (sessions,validity_months,revision,price_vnd,enabled,actor_id,recorded_at)
    SELECT ?,?,?,?,?,?,? WHERE COALESCE((SELECT MAX(revision) FROM subscription_v2_offers
      WHERE sessions=? AND validity_months=?),0)=? RETURNING *`)
    .bind(s,m,v+1,price,Number(enabled),actor,new Date().toISOString(),s,m,v).first<Row>();
  if(!row)conflict();
  return project(row);
}
export async function quoteOffer(db:D1Database,sessions:number,months:number,version:number){
  const row=await db.prepare(latest).bind(sessions,months).first<Row>();
  if(!row||row.revision!==version||row.enabled!==1)conflict();
  const offer=project(row);
  return {...offer,...quoteV2(offer),currency:'VND' as const};
}
