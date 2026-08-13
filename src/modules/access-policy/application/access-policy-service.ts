import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import { pinoLocalDate, pinoWeekStartsOn, pinoWeekUtcBounds } from "../../../platform/time/pino-calendar";
import { ACCESS_POLICY_VERSION, type EligibilityDecision } from "../domain/decision";

interface SessionRow { id:string; starts_at:string; path_program_id:string|null; running_class_id:string|null; flexible_home:number }
interface SubscriptionRow { id:string }

export class AccessPolicyService {
  constructor(private readonly db:D1Database) {}

  async evaluate(studentId:CanonicalId<"student">,sessionId:CanonicalId<"session">):Promise<EligibilityDecision>{
    const session=await this.db.prepare(`SELECT id,starts_at,path_program_id,running_class_id,flexible_home FROM sessions WHERE id=?`).bind(sessionId).first<SessionRow>();
    if(!session||!session.path_program_id)return denied("content_not_available");
    const offers=await this.db.prepare(`SELECT offer_type FROM session_access_offers WHERE session_id=?`).bind(sessionId).all<{offer_type:string}>();
    const offerSet=new Set(offers.results.map((row)=>row.offer_type));
    const localDate=pinoLocalDate(session.starts_at); const weekStartsOn=pinoWeekStartsOn(session.starts_at);
    if(offerSet.has("trial_premium")){
      const trial=await this.db.prepare(`SELECT id FROM student_trials WHERE student_id=? AND starts_on<=? AND ends_on>?`).bind(studentId,localDate,localDate).first<{id:string}>();
      if(trial)return eligible("trial_premium",weekStartsOn,parseCanonicalId<"student_trial">(trial.id),null,null,false);
    }
    const subscription=session.path_program_id?await this.effectiveSubscription(studentId,session.path_program_id,localDate):null;
    if(subscription&&offerSet.has("premium_home")&&(session.flexible_home===1||session.running_class_id)){
      const enrollment=session.flexible_home===0&&session.running_class_id?await this.db.prepare(`SELECT id FROM enrollments WHERE subscription_id=? AND student_id=? AND running_class_id=? AND status='active' AND starts_on<=? AND COALESCE(ends_on_exclusive,'9999-12-31')>?`).bind(subscription.id,studentId,session.running_class_id,localDate,localDate).first<{id:string}>():null;
      if(session.flexible_home===1||enrollment){
        const bounds=pinoWeekUtcBounds(weekStartsOn);
        const usage=await this.db.prepare(`SELECT count(*) count FROM booking_access_decisions d JOIN bookings b ON b.id=d.booking_id JOIN sessions s ON s.id=b.session_id WHERE d.access_reason='premium_home_path' AND d.subscription_id=? AND b.status IN ('holding','confirmed','attended','no_show') AND s.starts_at>=? AND s.starts_at<?`).bind(subscription.id,bounds.startsAt,bounds.endsAt).first<{count:number}>();
        const commitment=await this.db.prepare(`SELECT weekly_session_commitment FROM subscriptions WHERE id=?`).bind(subscription.id).first<{weekly_session_commitment:number}>();
        if((usage?.count??0)<(commitment?.weekly_session_commitment??0))return eligible("premium_home_path",weekStartsOn,null,parseCanonicalId<"subscription">(subscription.id),enrollment?parseCanonicalId<"enrollment">(enrollment.id):null,false);
      }
    }
    if(offerSet.has("explore")){
      const claim=await this.db.prepare(`SELECT 1 FROM weekly_explore_claims WHERE student_id=? AND week_starts_on=? AND status='active'`).bind(studentId,weekStartsOn).first();
      if(claim)return denied("weekly_explore_limit");
      const anyPremium=await this.db.prepare(`SELECT s.id FROM subscriptions s WHERE s.student_id=? AND s.status='active' AND s.service_starts_on<=? AND COALESCE(s.service_ends_on_exclusive,'9999-12-31')>? AND NOT EXISTS(SELECT 1 FROM subscription_pauses p WHERE p.subscription_id=s.id AND p.pause_starts_on<=? AND COALESCE(p.pause_ends_on_exclusive,'9999-12-31')>?) ORDER BY s.service_starts_on DESC LIMIT 1`).bind(studentId,localDate,localDate,localDate,localDate).first<{id:string}>();
      return eligible(anyPremium?"premium_explore":"free_explore",weekStartsOn,null,anyPremium?parseCanonicalId<"subscription">(anyPremium.id):null,null,true);
    }
    const consumedTrial=await this.db.prepare(`SELECT 1 FROM student_trials WHERE student_id=? AND ends_on<=?`).bind(studentId,localDate).first();
    return denied(consumedTrial?"trial_expired":"subscription_required");
  }

  private effectiveSubscription(studentId:CanonicalId<"student">,pathId:string,localDate:string):Promise<SubscriptionRow|null>{
    return this.db.prepare(`SELECT s.id FROM subscriptions s WHERE s.student_id=? AND s.path_program_id=? AND s.status='active' AND s.service_starts_on<=? AND COALESCE(s.service_ends_on_exclusive,'9999-12-31')>? AND NOT EXISTS(SELECT 1 FROM subscription_pauses p WHERE p.subscription_id=s.id AND p.pause_starts_on<=? AND COALESCE(p.pause_ends_on_exclusive,'9999-12-31')>?) ORDER BY s.service_starts_on DESC LIMIT 1`).bind(studentId,pathId,localDate,localDate,localDate,localDate).first<SubscriptionRow>();
  }
}
function eligible(reason:"trial_premium"|"premium_home_path"|"premium_explore"|"free_explore",weekStartsOn:string,trialId:CanonicalId<"student_trial">|null,subscriptionId:CanonicalId<"subscription">|null,enrollmentId:CanonicalId<"enrollment">|null,consumesExploreQuota:boolean):EligibilityDecision{return{outcome:"eligible",reason,policyVersion:ACCESS_POLICY_VERSION,consumesExploreQuota,weekStartsOn,trialId,subscriptionId,enrollmentId};}
function denied(reason:"weekly_explore_limit"|"subscription_required"|"trial_expired"|"content_not_available"):EligibilityDecision{return{outcome:"ineligible",reason,policyVersion:ACCESS_POLICY_VERSION,upgradeSuggested:true};}
