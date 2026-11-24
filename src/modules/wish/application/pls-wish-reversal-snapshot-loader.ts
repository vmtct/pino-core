// PAP-2029 / PNR-WISH. Internal authoritative read model, not ACL or a transport.
import type { PlsWishPity } from "../domain/pls-wish-plan";
import type { LoadedPlsWishReversal } from "./pls-wish-atomic-reversal-repository";
import type { WishCurrentOwner, WishReversalReceipt } from "../domain/pls-wish-reversal";

type ScopeRow={debit_id:string;student_profile_id:string;self_id:string;center_id:string;family_id:string;unit_cost:number;draw_count:number;self_version:number;expected_self_version:number;reversed:number};
type PityRow={debit_id:string;revision:number;action:string;before4:number;before5:number;before_featured:number;after4:number;after5:number;after_featured:number};
type OutcomeRow={ordinal:number;item_id:string;duplicate:number;grant_event_id:string|null;grant_revision:number|null;current_revision:number|null;current_status:string|null;current_provenance:string|null;current_event_id:string|null;dependent:number};
function check(ok:boolean,message:string): asserts ok {if(!ok)throw new Error(message);}

export class PlsWishReversalSnapshotLoader {
  constructor(private readonly db:D1Database){}
  // The authenticated caller must authorize access to this learner/current Center first.
  async load(eventId:string,centerId:string):Promise<LoadedPlsWishReversal>{
    const r=await this.db.prepare(`SELECT s.debit_id,s.student_profile_id,s.self_id,s.center_id,s.family_id,s.expected_self_version,d.unit_cost,d.draw_count,a.version self_version,
      EXISTS(SELECT 1 FROM pinoria_pls_wish_reversal_commits rc WHERE rc.debit_id=s.debit_id) reversed
      FROM pinoria_pls_wish_settlements s JOIN pinoria_pls_wish_settlement_commits done ON done.debit_id=s.debit_id
      JOIN pinoria_wish_pls_debits d ON d.id=s.debit_id
      JOIN student_profile_identity_view st ON st.id=s.student_profile_id AND st.status='ACTIVE'
      JOIN person_student_profile_links l ON l.student_profile_id=st.id
      JOIN pinoria_selfs a ON a.id=s.self_id AND a.person_id=l.person_id AND a.status='ACTIVE'
      JOIN student_center_affiliations c ON c.student_profile_id=st.id AND c.center_id=s.center_id
      JOIN centers ce ON ce.id=c.center_id AND ce.status='active'
      WHERE s.debit_id=? AND s.center_id=?`).bind(eventId,centerId).first<ScopeRow>();
    check(r!==null,"WISH_REVERSE_SCOPE");
    const original=await this.db.prepare("SELECT * FROM pinoria_pls_wish_pity_transitions WHERE debit_id=? AND action='DRAW' AND student_profile_id=? AND center_id=? AND family_id=?").bind(eventId,r.student_profile_id,r.center_id,r.family_id).first<PityRow>();
    const head=await this.db.prepare("SELECT * FROM pinoria_pls_wish_pity_transitions WHERE student_profile_id=? AND center_id=? AND family_id=? ORDER BY revision DESC LIMIT 1").bind(r.student_profile_id,r.center_id,r.family_id).first<PityRow>();
    check(original!==null&&head!==null,"WISH_PITY_EVIDENCE_MISSING");
    const pity=(p:PityRow,before:boolean):PlsWishPity=>({learnerId:r.student_profile_id,centerId:r.center_id,familyId:r.family_id,since4:before?p.before4:p.after4,since5:before?p.before5:p.after5,guarantee:(before?p.before_featured:p.after_featured)===1});
    const rows=(await this.db.prepare(`SELECT o.ordinal,o.item_id,o.duplicate,o.grant_event_id,g.revision grant_revision,
      own.revision current_revision,own.status current_status,own.provenance current_provenance,cur.id current_event_id,
      (EXISTS(SELECT 1 FROM pinoria_self_loadout_slots l WHERE l.self_id=s.self_id AND l.item_id=o.item_id)
      OR EXISTS(SELECT 1 FROM pinoria_self_active_sets a JOIN json_each(a.members_json) m WHERE a.self_id=s.self_id AND json_extract(m.value,'$.itemId')=o.item_id)
      OR EXISTS(SELECT 1 FROM pinoria_pls_wish_settlements later JOIN pinoria_pls_wish_settlement_commits done ON done.debit_id=later.debit_id
       JOIN pinoria_pls_wish_outcomes x ON x.debit_id=later.debit_id AND x.item_id=o.item_id
       WHERE later.self_id=s.self_id AND later.expected_self_version>s.expected_self_version
       AND NOT EXISTS(SELECT 1 FROM pinoria_pls_wish_reversal_commits rev WHERE rev.debit_id=later.debit_id))) dependent
      FROM pinoria_pls_wish_outcomes o JOIN pinoria_pls_wish_settlements s ON s.debit_id=o.debit_id
      LEFT JOIN pinoria_self_item_ownership_events g ON g.id=o.grant_event_id AND g.self_id=s.self_id AND g.item_id=o.item_id AND g.action='GRANT' AND g.provenance='WISH_DRAW'
      LEFT JOIN pinoria_self_item_ownership own ON own.self_id=s.self_id AND own.item_id=o.item_id
      LEFT JOIN pinoria_self_item_ownership_events cur ON cur.self_id=own.self_id AND cur.item_id=own.item_id AND cur.revision=own.revision AND cur.action='GRANT'
      WHERE o.debit_id=? ORDER BY o.ordinal`).bind(eventId).all<OutcomeRow>()).results;
    check(rows.length===r.draw_count,"WISH_RECEIPT_CORRUPT");
    const owners:WishCurrentOwner[]=[];
    const outcomes:WishReversalReceipt["outcomes"]=rows.map(o=>{
      check(o.duplicate===0||o.duplicate===1,"WISH_RECEIPT_CORRUPT");
      if(o.duplicate===1){check(o.grant_event_id===null,"WISH_RECEIPT_CORRUPT");return {ordinal:o.ordinal,itemId:o.item_id,duplicate:true,grant:null};}
      check(o.grant_event_id!==null&&o.grant_revision!==null,"WISH_RECEIPT_CORRUPT");
      if(o.current_revision!==null&&(o.current_status==="ACTIVE"||o.current_status==="REVOKED")&&o.current_provenance!==null){
        owners.push({itemId:o.item_id,status:o.current_status,revision:o.current_revision,provenance:o.current_provenance,grantEventId:o.current_event_id??"",dependent:o.dependent!==0});
      }
      return {ordinal:o.ordinal,itemId:o.item_id,duplicate:false,grant:{itemId:o.item_id,eventId:o.grant_event_id,revision:o.grant_revision}};
    });
    return {receipt:{eventId:r.debit_id,selfId:r.self_id,unitCost:r.unit_cost,count:r.draw_count,pityBefore:pity(original,true),pityAfter:pity(original,false),pityRevision:original.revision,outcomes},
      state:{selfId:r.self_id,selfVersion:r.self_version,pityHeadEventId:head.debit_id,pityRevision:head.revision,pity:pity(head,false),alreadyReversed:r.reversed!==0,owners}};
  }
}
