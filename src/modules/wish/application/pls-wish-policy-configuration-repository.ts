// PAP-2029 / PNR-WISH. Internal policy configuration; no exposed HO route.
import type { RequestContext } from "../../../app/request-context";
import { createCanonicalId, parseCanonicalId } from "../../../platform/ids/canonical-id";
import { D1AtomicWriter } from "../../../platform/persistence/atomic-writer";
import { AuditRepository } from "../../../platform/audit/audit-repository";
import { createAuditEvent } from "../../../platform/audit/audit-factory";
import { validatePlsWishPolicy, type PlsWishPolicy } from "../domain/pls-wish-plan";

import { policyRevealMedia, type WishRevealMedia } from "../domain/pls-wish-reveal-media";
export type PolicyDefinition=Omit<PlsWishPolicy,"centerId"|"revisionId"|"cost">&{media?:WishRevealMedia};
type DraftRow={center_id:string;version:number;base_pointer_version:number;name:string;unit_cost:number;definition_json:string};
function check(ok:boolean,message:string): asserts ok {if(!ok)throw new Error(message);}
const version=(x:number)=>Number.isSafeInteger(x)&&x>=0&&x<Number.MAX_SAFE_INTEGER;

// The HO transport must resolve and authorize the canonical protected Founder
// user first. A generic user context is not authorization to invoke this repository.
export class PlsWishPolicyConfigurationRepository {
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}
  private actor(context:RequestContext){
    const a=context.actor;check(a?.actorType==="user"&&!a.support,"WISH_CONFIGURATION_ACTOR_REQUIRED");return a.actorId;
  }
  private validate(centerId:string,cost:number,definition:PolicyDefinition){
    check(Number.isSafeInteger(cost)&&cost>=1&&cost<=1000000,"WISH_INVALID_COST");
    validatePlsWishPolicy({...definition,centerId,revisionId:"draft",cost}); policyRevealMedia(definition);
  }
  async saveDraft(context:RequestContext,input:{centerId:string;expectedDraftVersion:number;expectedPointerVersion:number;name:string;cost:number;definition:PolicyDefinition}){
    const actor=this.actor(context),centerId=parseCanonicalId<"center">(input.centerId),at=this.clock().toISOString();
    check(version(input.expectedDraftVersion)&&version(input.expectedPointerVersion)&&input.name.trim().length>0&&input.name.trim().length<=160,"WISH_INVALID_DRAFT");
    this.validate(centerId,input.cost,input.definition);
    const next=input.expectedDraftVersion+1;
    const definition=JSON.stringify({rates:input.definition.rates,hard4:input.definition.hard4,hard5:input.definition.hard5,soft5:input.definition.soft5,curve:input.definition.curve,featuredGuarantee:input.definition.featuredGuarantee,media:policyRevealMedia(input.definition)});
    await new D1AtomicWriter(this.db).commit([
      this.db.prepare("INSERT INTO pinoria_pls_wish_policy_drafts VALUES(?,?,?,?,?,?,?,?)").bind(centerId,next,input.expectedPointerVersion,input.name.trim(),input.cost,definition,actor,at),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_WISH_POLICY_DRAFT","center",centerId,{draftVersion:next,basePointerVersion:input.expectedPointerVersion},undefined,at))
    ]);
    return {centerId,draftVersion:next,basePointerVersion:input.expectedPointerVersion};
  }
  // A policy may be stored independently of banners; draw still validates the
  // applicable pair. No implicit Global policy fallback or banner mutation.
  async publish(context:RequestContext,input:{centerId:string;draftVersion:number;expectedPointerVersion:number}){
    const actor=this.actor(context),centerId=parseCanonicalId<"center">(input.centerId),at=this.clock().toISOString();
    check(version(input.draftVersion)&&input.draftVersion>0&&version(input.expectedPointerVersion),"WISH_INVALID_PUBLICATION");
    const d=await this.db.prepare("SELECT * FROM pinoria_pls_wish_policy_drafts WHERE center_id=? AND version=?").bind(centerId,input.draftVersion).first<DraftRow>();
    check(d!==null&&d.base_pointer_version===input.expectedPointerVersion,"WISH_POLICY_DRAFT_BASE_STALE");
    const definition=JSON.parse(d.definition_json) as PolicyDefinition;
    this.validate(centerId,d.unit_cost,definition);
    const revisionId=createCanonicalId<"pinoria_wish_policy_revision">();
    const statements=[
      this.db.prepare(`INSERT INTO pinoria_pls_wish_policy_revisions(id,center_id,sequence,name,unit_cost,definition_json,actor_user_id,created_at)
      VALUES(?,?,1+(SELECT COALESCE(max(sequence),0) FROM pinoria_pls_wish_policy_revisions WHERE center_id=?),?,?,?,?,?)`).bind(revisionId,centerId,centerId,d.name,d.unit_cost,d.definition_json,actor,at),
      input.expectedPointerVersion===0
      ?this.db.prepare("INSERT INTO pinoria_pls_wish_active_policy VALUES(?,?,1,1)").bind(centerId,revisionId)
      :this.db.prepare("UPDATE pinoria_pls_wish_active_policy SET revision_id=?,version=version+1,active=1 WHERE center_id=? AND version=?").bind(revisionId,centerId,input.expectedPointerVersion),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_WISH_POLICY_PUBLISH","center",centerId,{revisionId,draftVersion:input.draftVersion,pointerVersion:input.expectedPointerVersion+1},undefined,at)),
      this.db.prepare("INSERT INTO pinoria_pls_wish_policy_publications VALUES(?,?,?,?,?,?)").bind(centerId,input.draftVersion,revisionId,input.expectedPointerVersion,actor,at)
    ];
    await new D1AtomicWriter(this.db).commit(statements);
    return {centerId,revisionId,version:input.expectedPointerVersion+1};
  }

  async retire(context:RequestContext,input:{centerId:string;revisionId:string;expectedPointerVersion:number;reason:string}){
    const actor=this.actor(context),centerId=parseCanonicalId<"center">(input.centerId),at=this.clock().toISOString();
    const reason=input.reason.trim();
    check(version(input.expectedPointerVersion)&&input.expectedPointerVersion>0&&reason.length>0&&reason.length<=1000,"WISH_INVALID_RETIREMENT");
    // Explicit pre-read prevents a replayed already-retired pointer from appearing
    // to succeed; final receipt uniqueness and pointer assertion close the race.
    const active=await this.db.prepare("SELECT revision_id FROM pinoria_pls_wish_active_policy WHERE center_id=? AND revision_id=? AND version=? AND active=1").bind(centerId,input.revisionId,input.expectedPointerVersion).first<{revision_id:string}>();
    check(active!==null,"WISH_POLICY_STALE");
    const next=input.expectedPointerVersion+1;
    await new D1AtomicWriter(this.db).commit([
      this.db.prepare("UPDATE pinoria_pls_wish_active_policy SET version=version+1,active=0 WHERE center_id=? AND revision_id=? AND version=? AND active=1").bind(centerId,input.revisionId,input.expectedPointerVersion),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_WISH_POLICY_RETIRE","center",centerId,{revisionId:input.revisionId,pointerVersion:next,reason},undefined,at)),
      this.db.prepare("INSERT INTO pinoria_pls_wish_policy_retirements VALUES(?,?,?,?,?,?)").bind(centerId,next,input.revisionId,actor,reason,at)
    ]);
    return {centerId,revisionId:input.revisionId,version:next,active:false};
  }

}
