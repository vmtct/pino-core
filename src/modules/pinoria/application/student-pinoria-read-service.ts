import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";

interface Row {
  companion_id:string; acquired_at:string; companion_status:string;
  species_id:string; species_key:string; display_name:string;
  companion_asset_key:string; sigil_asset_key:string|null;
  materialization_level:number; progression_state:string;
  stage_feed_count:number; readiness_rule_key:string|null; version:number;
}
interface VisitRow{id:string;center_id:string;checked_in_at:string;}
type FeedReason="NO_OPEN_VISIT"|"MULTIPLE_OPEN_VISITS"|"NO_FRUIT"|"RITUAL_READY"|"FEED_LIMIT_REACHED"|"LEVEL_UNDEFINED"|null;

export class StudentPinoriaReadService {
  constructor(private readonly db:D1Database){}

  async summary(studentProfileId:CanonicalId<"student_profile">){
    const wallet=await this.db.prepare(`SELECT balance FROM pinoria_resource_wallets WHERE student_profile_id=? AND resource_type='FRUIT'`).bind(studentProfileId).first<{balance:number}>();
    const sigil=await this.db.prepare(`SELECT id,awarded_at FROM pinoria_competency_credentials WHERE student_profile_id=? AND credential_key='WATER_SIGIL'`).bind(studentProfileId).first<{id:string;awarded_at:string}>();
    const visits=(await this.db.prepare(`SELECT id,center_id,checked_in_at FROM student_visits WHERE student_profile_id=? AND checked_out_at IS NULL ORDER BY checked_in_at DESC,id DESC LIMIT 2`).bind(studentProfileId).all<VisitRow>()).results;
    const rows=(await this.db.prepare(`SELECT c.id companion_id,c.acquired_at,c.status companion_status,s.id species_id,s.species_key,s.display_name,s.companion_asset_key,s.sigil_asset_key,p.materialization_level,p.state progression_state,p.stage_feed_count,p.readiness_rule_key,p.version FROM pinoria_companions c JOIN pinoria_companion_species s ON s.id=c.species_id JOIN pinoria_companion_progression p ON p.companion_id=c.id WHERE c.student_profile_id=? AND c.status='ACTIVE' ORDER BY c.acquired_at,c.id`).bind(studentProfileId).all<Row>()).results;
    const fruitBalance=wallet?.balance??0,visitState=visits.length===0?"NONE":visits.length===1?"OPEN":"AMBIGUOUS";
    return {
      fruitBalance,
      waterSigil:sigil?{credentialId:parseCanonicalId<"pinoria_competency_credential">(sigil.id),awardedAt:sigil.awarded_at}:null,
      operationContext:{visitState,openVisit:visits.length===1?{visitId:parseCanonicalId<"student_visit">(visits[0]!.id),centerId:parseCanonicalId<"center">(visits[0]!.center_id),checkedInAt:visits[0]!.checked_in_at}:null},
      companions:rows.map(row=>({
        companionId:parseCanonicalId<"pinoria_companion">(row.companion_id), acquiredAt:row.acquired_at, status:row.companion_status,
        species:{id:parseCanonicalId<"pinoria_companion_species">(row.species_id),key:row.species_key,displayName:row.display_name,companionAssetKey:row.companion_asset_key,sigilAssetKey:row.sigil_asset_key},
        materializationLevel:row.materialization_level,state:row.progression_state,stageFeedCount:row.stage_feed_count,readinessRuleKey:row.readiness_rule_key,version:row.version,
        actions:{feed:feedAvailability(row,fruitBalance,visitState)},
      })),
    };
  }
}

function feedAvailability(row:Row,fruitBalance:number,visitState:"NONE"|"OPEN"|"AMBIGUOUS"):{available:boolean;reason:FeedReason}{
  if(visitState==="NONE")return{available:false,reason:"NO_OPEN_VISIT"};
  if(visitState==="AMBIGUOUS")return{available:false,reason:"MULTIPLE_OPEN_VISITS"};
  if(fruitBalance<1)return{available:false,reason:"NO_FRUIT"};
  if(row.materialization_level>=3)return{available:false,reason:"LEVEL_UNDEFINED"};
  if(row.progression_state!=="GROWING")return{available:false,reason:"RITUAL_READY"};
  const limit=row.materialization_level===1?2:5;
  if(row.stage_feed_count>=limit)return{available:false,reason:"FEED_LIMIT_REACHED"};
  return{available:true,reason:null};
}
