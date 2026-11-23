import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {receipt,replay,validateReplay} from "../../participation/application/participation-support";

const OPEN_SCOPE="pinoria.onboarding.open";
const SELECT_SCOPE="pinoria.onboarding.select";
const COMMIT_SCOPE="pinoria.onboarding.commit";
const SLOT_NAMES=["HEAD/HAIR","FACE","HEADWEAR","OUTFIT","BACK","AURA_BACK","AURA_GROUND","PATH_MARK"] as const;
type Slot=(typeof SLOT_NAMES)[number];
type ReplayEvidence={idempotencyKeyHash:string;requestFingerprint:string};
type SetMemberRow={variant_id:string;variant_name:string;slot:string|null;asset_key:string;render_mode:string;render_metadata_json:string;variant_status:string;wearable_status:string;sort_order:number};
type SetRow={id:string;display_name:string;webm_asset_key:string|null;status:string;version:number;binding_status:string|null};
type GrantRow={id:string;pinoria_self_id:string;attempt:number;status:"AVAILABLE"|"CONSUMED"|"REVOKED";reason:"INITIAL"|"MANUAL_RERUN";granted_at:string;consumed_at:string|null;revoked_at:string|null};
type SessionRow={id:string;grant_id:string;center_id:string;selected_set_id:string|null;selected_set_version:number|null;status:"OPEN"|"COMMITTED"|"CANCELLED"|"EXPIRED";opened_by_user_id:string;opened_at:string;expires_at:string;character_id:string|null;presentation_id:string|null;committed_at:string|null;version:number};

export type StarterSetMember={variantId:CanonicalId<"pinoria_wearable_variant">;displayName:string;slot:Slot|null;assetKey:string;renderMode:string;renderMetadata:Record<string,unknown>;sortOrder:number};
export type StarterSetProjection={id:CanonicalId<"pinoria_ward_set">;displayName:string;version:number;webmAssetKey:string|null;members:StarterSetMember[];slots:Record<Slot,CanonicalId<"pinoria_wearable_variant">|null>};
export type OnboardingGrantProjection={id:CanonicalId<"pinoria_onboarding_grant">;pinoriaSelfId:CanonicalId<"pinoria_self">;attempt:number;status:GrantRow["status"];reason:GrantRow["reason"];grantedAt:string;consumedAt:string|null;revokedAt:string|null};
export type OnboardingSessionProjection={id:CanonicalId<"pinoria_onboarding_session">;grantId:CanonicalId<"pinoria_onboarding_grant">;pinoriaSelfId:CanonicalId<"pinoria_self">;centerId:CanonicalId<"center">;status:SessionRow["status"];selectedSet:StarterSetProjection|null;selectedSetVersion:number|null;selectionStale:boolean;openedAt:string;expiresAt:string;characterId:CanonicalId<"pinoria_character">|null;presentationId:string|null;committedAt:string|null;version:number};
export type OnboardingCommitResult={sessionId:CanonicalId<"pinoria_onboarding_session">;grantId:CanonicalId<"pinoria_onboarding_grant">;pinoriaSelfId:CanonicalId<"pinoria_self">;characterId:CanonicalId<"pinoria_character">;presentationId:string;setId:CanonicalId<"pinoria_ward_set">;setVersion:number;version:number;slots:Record<Slot,CanonicalId<"pinoria_wearable_variant">|null>;committedAt:string};

export class PinoriaOnboardingService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}

  async starterSets():Promise<StarterSetProjection[]>{
    const rows=(await this.db.prepare(`SELECT s.id,s.display_name,s.webm_asset_key,s.status,s.version,b.status binding_status
      FROM pinoria_ward_sets s JOIN pinoria_onboarding_set_bindings b ON b.set_id=s.id
      WHERE b.status='ENABLED' AND s.status='ACTIVE' ORDER BY s.display_name,s.id`).all<SetRow>()).results;
    const out:StarterSetProjection[]=[];
    for(const row of rows){try{out.push(await this.starterSet(parseCanonicalId<"pinoria_ward_set">(row.id),row.version,true));}catch(error){if(error instanceof DomainError)continue;throw error;}}
    return out;
  }

  async setStarterBinding(context:RequestContext,input:{setId:CanonicalId<"pinoria_ward_set">;enabled:boolean;updatedByUserId:CanonicalId<"access_user">}){
    if(input.enabled)await this.starterSet(input.setId,undefined,false);
    const current=await this.db.prepare(`SELECT status,version FROM pinoria_onboarding_set_bindings WHERE set_id=?`).bind(input.setId).first<{status:string;version:number}>();
    const status=input.enabled?"ENABLED":"DISABLED",at=this.clock().toISOString();
    if(current?.status===status)return{setId:input.setId,status,version:current.version,starter:input.enabled?await this.starterSet(input.setId,undefined,false):null};
    const next=current?current.version+1:1;
    const mutation=current
      ?this.db.prepare(`UPDATE pinoria_onboarding_set_bindings SET status=?,updated_by_user_id=?,updated_at=?,version=version+1 WHERE set_id=? AND version=?`).bind(status,input.updatedByUserId,at,input.setId,current.version)
      :this.db.prepare(`INSERT INTO pinoria_onboarding_set_bindings(set_id,status,updated_by_user_id,created_at,updated_at,version) VALUES(?,?,?,?,?,1)`).bind(input.setId,status,input.updatedByUserId,at,at);
    const audit=new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_ONBOARDING_SET_BINDING_CHANGED","pinoria_ward_set",input.setId,{status,version:next},{type:"user",id:input.updatedByUserId},at));
    await new D1AtomicWriter(this.db).commit([mutation,audit]);
    return{setId:input.setId,status,version:next,starter:input.enabled?await this.starterSet(input.setId,undefined,false):null};
  }

  async grantStatus(pinoriaSelfId:CanonicalId<"pinoria_self">){
    await this.requireSelf(pinoriaSelfId);
    const rows=(await this.db.prepare(`SELECT id,pinoria_self_id,attempt,status,reason,granted_at,consumed_at,revoked_at FROM pinoria_onboarding_grants WHERE pinoria_self_id=? ORDER BY attempt DESC`).bind(pinoriaSelfId).all<GrantRow>()).results;
    const character=await this.db.prepare(`SELECT id FROM pinoria_characters WHERE pinoria_self_id=?`).bind(pinoriaSelfId).first<{id:string}>();
    return{pinoriaSelfId,characterId:character?parseCanonicalId<"pinoria_character">(character.id):null,available:rows.find(row=>row.status==="AVAILABLE")?projectGrant(rows.find(row=>row.status==="AVAILABLE")!):null,history:rows.map(projectGrant)};
  }

  async grant(context:RequestContext,input:{pinoriaSelfId:CanonicalId<"pinoria_self">;grantedByUserId:CanonicalId<"access_user">}):Promise<OnboardingGrantProjection>{
    await this.requireSelf(input.pinoriaSelfId);
    const available=await this.availableGrant(input.pinoriaSelfId);if(available)return projectGrant(available);
    const latest=await this.db.prepare(`SELECT COALESCE(MAX(attempt),0) attempt FROM pinoria_onboarding_grants WHERE pinoria_self_id=?`).bind(input.pinoriaSelfId).first<{attempt:number}>();
    const character=await this.db.prepare(`SELECT id FROM pinoria_characters WHERE pinoria_self_id=?`).bind(input.pinoriaSelfId).first<{id:string}>();
    const attempt=Number(latest?.attempt??0)+1,reason=character?"MANUAL_RERUN":"INITIAL",id=createCanonicalId<"pinoria_onboarding_grant">(),at=this.clock().toISOString();
    try{
      await new D1AtomicWriter(this.db).commit([
        this.db.prepare(`INSERT INTO pinoria_onboarding_grants(id,pinoria_self_id,attempt,status,reason,granted_by_user_id,granted_at,consumed_at,revoked_at) VALUES(?,?,?,'AVAILABLE',?,?,?,NULL,NULL)`).bind(id,input.pinoriaSelfId,attempt,reason,input.grantedByUserId,at),
        new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_ONBOARDING_GRANT_ENABLED","pinoria_self",input.pinoriaSelfId,{grantId:id,attempt,reason},{type:"user",id:input.grantedByUserId},at)),
      ]);
    }catch(error){const raced=await this.availableGrant(input.pinoriaSelfId);if(raced)return projectGrant(raced);throw error;}
    return{id,pinoriaSelfId:input.pinoriaSelfId,attempt,status:"AVAILABLE",reason,grantedAt:at,consumedAt:null,revokedAt:null};
  }

  async revokeGrant(context:RequestContext,input:{pinoriaSelfId:CanonicalId<"pinoria_self">;revokedByUserId:CanonicalId<"access_user">}){
    const current=await this.availableGrant(input.pinoriaSelfId);if(!current)return this.grantStatus(input.pinoriaSelfId);
    const at=this.clock().toISOString();
    await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE pinoria_onboarding_grants SET status='REVOKED',revoked_at=? WHERE id=? AND status='AVAILABLE'`).bind(at,current.id),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_ONBOARDING_GRANT_REVOKED","pinoria_self",input.pinoriaSelfId,{grantId:current.id,attempt:current.attempt},{type:"user",id:input.revokedByUserId},at)),
    ]);
    return this.grantStatus(input.pinoriaSelfId);
  }

  async eligible(centerId:CanonicalId<"center">){
    const rows=(await this.db.prepare(`SELECT g.id grant_id,g.pinoria_self_id,g.attempt,g.reason,
      CASE WHEN sm.id IS NOT NULL THEN 'STAFF' ELSE 'STUDENT' END recipient_type,
      COALESCE(sm.display_label,sp.display_name) display_name
      FROM pinoria_onboarding_grants g
      JOIN pinoria_selfs ps ON ps.id=g.pinoria_self_id AND ps.status='ACTIVE'
      LEFT JOIN person_staff_member_links sl ON sl.person_id=ps.person_id
      LEFT JOIN workforce_staff_members sm ON sm.id=sl.staff_member_id AND sm.status='active'
      LEFT JOIN person_student_profile_links pl ON pl.person_id=ps.person_id
      LEFT JOIN student_profile_identity_view sp ON sp.id=pl.student_profile_id AND sp.status='ACTIVE'
      WHERE g.status='AVAILABLE' AND (
        EXISTS(SELECT 1 FROM student_visits v JOIN person_student_profile_links l ON l.student_profile_id=v.student_profile_id WHERE l.person_id=ps.person_id AND v.center_id=? AND v.checked_out_at IS NULL)
        OR EXISTS(SELECT 1 FROM workforce_timekeeping_sessions t JOIN person_staff_member_links l ON l.staff_member_id=t.staff_member_id WHERE l.person_id=ps.person_id AND t.center_id=? AND t.status='OPEN')
      )
      ORDER BY display_name,g.pinoria_self_id`).bind(centerId,centerId).all<{grant_id:string;pinoria_self_id:string;attempt:number;reason:"INITIAL"|"MANUAL_RERUN";recipient_type:"STUDENT"|"STAFF";display_name:string}>()).results;
    return rows.map(row=>({grantId:parseCanonicalId<"pinoria_onboarding_grant">(row.grant_id),pinoriaSelfId:parseCanonicalId<"pinoria_self">(row.pinoria_self_id),attempt:row.attempt,reason:row.reason,recipientType:row.recipient_type,displayName:row.display_name}));
  }

  async open(context:RequestContext,input:ReplayEvidence&{pinoriaSelfId:CanonicalId<"pinoria_self">;centerId:CanonicalId<"center">;openedByUserId:CanonicalId<"access_user">}):Promise<OnboardingSessionProjection>{
    validateReplay(input);const prior=await replay<{sessionId:string}>(this.db,OPEN_SCOPE,input);if(prior)return this.session(parseCanonicalId<"pinoria_onboarding_session">(prior.sessionId));
    const grant=await this.availableGrant(input.pinoriaSelfId);if(!grant)grantUnavailable();await this.requirePresence(input.pinoriaSelfId,input.centerId);
    const now=this.clock().toISOString();
    const existing=await this.db.prepare(`SELECT id,center_id,expires_at FROM pinoria_onboarding_sessions WHERE grant_id=? AND status='OPEN' ORDER BY opened_at DESC,id DESC LIMIT 1`).bind(grant.id).first<{id:string;center_id:string;expires_at:string}>();
    if(existing&&Date.parse(existing.expires_at)>this.clock().valueOf()){
      if(existing.center_id!==input.centerId)conflict("Onboarding grant already has an open session in another Center");
      return this.session(parseCanonicalId<"pinoria_onboarding_session">(existing.id));
    }
    if(existing)await this.db.prepare(`UPDATE pinoria_onboarding_sessions SET status='EXPIRED',version=version+1 WHERE id=? AND status='OPEN' AND expires_at<=?`).bind(existing.id,now).run();
    const id=createCanonicalId<"pinoria_onboarding_session">(),openedAt=now,expiresAt=new Date(this.clock().valueOf()+30*60*1000).toISOString();
    try{await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`INSERT INTO pinoria_onboarding_sessions(id,grant_id,center_id,selected_set_id,selected_set_version,status,opened_by_user_id,opened_at,expires_at,character_id,presentation_id,committed_at,version) VALUES(?,?,?,NULL,NULL,'OPEN',?,?,?,NULL,NULL,NULL,1)`).bind(id,grant.id,input.centerId,input.openedByUserId,openedAt,expiresAt),
      receipt(this.db,OPEN_SCOPE,input,id,{sessionId:id},openedAt),
    ]);}catch(error){
      const raced=await replay<{sessionId:string}>(this.db,OPEN_SCOPE,input);if(raced)return this.session(parseCanonicalId<"pinoria_onboarding_session">(raced.sessionId));
      const converged=await this.db.prepare(`SELECT id,center_id FROM pinoria_onboarding_sessions WHERE grant_id=? AND status='OPEN'`).bind(grant.id).first<{id:string;center_id:string}>();
      if(converged){if(converged.center_id!==input.centerId)conflict("Onboarding grant already has an open session in another Center");return this.session(parseCanonicalId<"pinoria_onboarding_session">(converged.id));}
      throw error;
    }
    return this.session(id);
  }

  async selectSet(input:ReplayEvidence&{sessionId:CanonicalId<"pinoria_onboarding_session">;setId:CanonicalId<"pinoria_ward_set">;expectedVersion:number}):Promise<OnboardingSessionProjection>{
    validateReplay(input);const prior=await replay<{sessionId:string}>(this.db,SELECT_SCOPE,input);if(prior)return this.session(parseCanonicalId<"pinoria_onboarding_session">(prior.sessionId));
    const current=await this.sessionRow(input.sessionId);this.requireOpen(current);if(current.version!==input.expectedVersion)stale();
    const set=await this.starterSet(input.setId,undefined,true),at=this.clock().toISOString();
    try{await new D1AtomicWriter(this.db).commit([
      this.db.prepare(`UPDATE pinoria_onboarding_sessions SET selected_set_id=?,selected_set_version=?,version=version+1 WHERE id=? AND status='OPEN' AND version=?`).bind(set.id,set.version,input.sessionId,input.expectedVersion),
      receipt(this.db,SELECT_SCOPE,input,input.sessionId,{sessionId:input.sessionId},at),
    ]);}catch(error){const raced=await replay<{sessionId:string}>(this.db,SELECT_SCOPE,input);if(raced)return this.session(input.sessionId);throw error;}
    const changed=await this.sessionRow(input.sessionId);if(changed.version!==input.expectedVersion+1)stale();return this.session(input.sessionId);
  }

  async commit(context:RequestContext,input:ReplayEvidence&{sessionId:CanonicalId<"pinoria_onboarding_session">;expectedVersion:number;committedByUserId:CanonicalId<"access_user">}):Promise<OnboardingCommitResult>{
    validateReplay(input);const prior=await replay<OnboardingCommitResult>(this.db,COMMIT_SCOPE,input);if(prior)return prior;
    const already=await this.committedResult(input.sessionId);if(already)return already;
    const session=await this.sessionRow(input.sessionId);this.requireOpen(session);if(session.version!==input.expectedVersion)stale();if(!session.selected_set_id||!session.selected_set_version)invalid("Select a Starter Set before committing");
    const grant=await this.db.prepare(`SELECT id,pinoria_self_id,attempt,status,reason,granted_at,consumed_at,revoked_at FROM pinoria_onboarding_grants WHERE id=?`).bind(session.grant_id).first<GrantRow>();if(!grant||grant.status!=="AVAILABLE")grantUnavailable();
    const selfId=parseCanonicalId<"pinoria_self">(grant.pinoria_self_id),centerId=parseCanonicalId<"center">(session.center_id);await this.requirePresence(selfId,centerId);
    const set=await this.starterSet(parseCanonicalId<"pinoria_ward_set">(session.selected_set_id),session.selected_set_version,true);
    const at=this.clock().toISOString(),existingCharacter=await this.db.prepare(`SELECT id,student_profile_id,config_json FROM pinoria_characters WHERE pinoria_self_id=?`).bind(selfId).first<{id:string;student_profile_id:string|null;config_json:string}>();
    const student=await this.db.prepare(`SELECT l.student_profile_id FROM pinoria_selfs ps JOIN person_student_profile_links l ON l.person_id=ps.person_id WHERE ps.id=?`).bind(selfId).first<{student_profile_id:string}>();
    const studentProfileId=student?.student_profile_id?parseCanonicalId<"student_profile">(student.student_profile_id):null;
    const characterId=existingCharacter?parseCanonicalId<"pinoria_character">(existingCharacter.id):createCanonicalId<"pinoria_character">();
    const currentLoadout=await this.db.prepare(`SELECT version,student_profile_id,pinoria_self_id FROM pinoria_character_loadouts WHERE character_id=?`).bind(characterId).first<{version:number;student_profile_id:string|null;pinoria_self_id:string|null}>(),loadoutVersion=Number(currentLoadout?.version??0)+1;
    const presentationId=createCanonicalId<"pinoria_tv_presentation">();
    const result:OnboardingCommitResult={sessionId:input.sessionId,grantId:parseCanonicalId<"pinoria_onboarding_grant">(grant.id),pinoriaSelfId:selfId,characterId,presentationId,setId:set.id,setVersion:set.version,version:loadoutVersion,slots:set.slots,committedAt:at};
    const statements:D1PreparedStatement[]=[];
    if(!existingCharacter)statements.push(this.db.prepare(`INSERT INTO pinoria_characters(id,student_profile_id,source_preset_id,config_json,created_at,updated_at,version,pinoria_self_id) VALUES(?,?,NULL,?,?,?,1,?)`).bind(characterId,studentProfileId,JSON.stringify(characterConfig(set)),at,at,selfId));
    for(const member of set.members)statements.push(this.db.prepare(`INSERT OR IGNORE INTO pinoria_self_wearable_variant_grants(pinoria_self_id,variant_id,acquisition_provenance,source_reference,granted_by_user_id,granted_at) VALUES(?,?,'STARTER_ONBOARDING',?,?,?)`).bind(selfId,member.variantId,`onboarding:${input.sessionId}`,input.committedByUserId,at));
    if(studentProfileId){
      const state=await this.db.prepare(`SELECT version FROM pinoria_wardrobe_state WHERE student_profile_id=?`).bind(studentProfileId).first<{version:number}>(),wardrobeVersion=Number(state?.version??0);
      for(const member of set.members)statements.push(this.db.prepare(`INSERT OR IGNORE INTO pinoria_manual_wearable_variant_grants(student_profile_id,variant_id,acquisition_provenance,source_reference,granted_by_user_id,granted_at,wardrobe_version_before,grant_policy)
        SELECT ?,?,'STAFF_GRANT',?,?,?,?, 'CATALOG_ACTIVE'
        WHERE NOT EXISTS(SELECT 1 FROM pinoria_student_wearable_variants o WHERE o.student_profile_id=? AND o.variant_id=?)
          AND NOT EXISTS(SELECT 1 FROM pinoria_manual_wearable_variant_grants g WHERE g.student_profile_id=? AND g.variant_id=?)
          AND NOT EXISTS(SELECT 1 FROM pinoria_shop_purchases p WHERE p.student_profile_id=? AND p.variant_id=?)`).bind(studentProfileId,member.variantId,`onboarding:${input.sessionId}`,input.committedByUserId,at,wardrobeVersion,studentProfileId,member.variantId,studentProfileId,member.variantId,studentProfileId,member.variantId));
      statements.push(state
        ?this.db.prepare(`UPDATE pinoria_wardrobe_state SET version=version+1,updated_at=? WHERE student_profile_id=? AND version=?`).bind(at,studentProfileId,wardrobeVersion)
        :this.db.prepare(`INSERT INTO pinoria_wardrobe_state(student_profile_id,version,created_at,updated_at) VALUES(?,1,?,?)`).bind(studentProfileId,at,at));
    }
    statements.push(currentLoadout
      ?this.db.prepare(`UPDATE pinoria_character_loadouts SET last_command_key_hash=?,updated_at=?,version=version+1 WHERE character_id=? AND version=?`).bind(input.idempotencyKeyHash,at,characterId,currentLoadout.version)
      :this.db.prepare(`INSERT INTO pinoria_character_loadouts(character_id,student_profile_id,pinoria_self_id,last_command_key_hash,version,created_at,updated_at) VALUES(?,?,?,?,1,?,?)`).bind(characterId,studentProfileId,selfId,input.idempotencyKeyHash,at,at));
    statements.push(receipt(this.db,COMMIT_SCOPE,input,characterId,result,at));
    if(currentLoadout)statements.push(this.db.prepare(`DELETE FROM pinoria_character_loadout_slots WHERE character_id=?`).bind(characterId));
    for(const slot of SLOT_NAMES){const variantId=set.slots[slot];if(variantId)statements.push(this.db.prepare(`INSERT INTO pinoria_character_loadout_slots(character_id,slot,variant_id,loadout_version) VALUES(?,?,?,?)`).bind(characterId,slot,variantId,loadoutVersion));}
    const visit=studentProfileId?await this.db.prepare(`SELECT id FROM student_visits WHERE student_profile_id=? AND center_id=? AND checked_out_at IS NULL ORDER BY checked_in_at DESC LIMIT 1`).bind(studentProfileId,centerId).first<{id:string}>():null;
    statements.push(this.db.prepare(`INSERT INTO pinoria_tv_presentation_events(id,center_id,student_profile_id,visit_id,pinoria_self_id,event_kind,payload_json,created_at) VALUES(?,?,?,?,?,'ONBOARDING_CEREMONY',?,?)`).bind(presentationId,centerId,studentProfileId,visit?.id??null,selfId,JSON.stringify({kind:"ONBOARDING_CEREMONY",projection:{pinoriaSelfId:selfId,characterId,setId:set.id,setVersion:set.version,setDisplayName:set.displayName,displayName:await this.displayName(selfId),webmAssetKey:set.webmAssetKey,members:set.members,slots:set.slots}}),at));
    statements.push(
      this.db.prepare(`UPDATE pinoria_onboarding_grants SET status='CONSUMED',consumed_at=? WHERE id=? AND status='AVAILABLE'`).bind(at,grant.id),
      this.db.prepare(`UPDATE pinoria_onboarding_sessions SET status='COMMITTED',character_id=?,presentation_id=?,committed_at=?,version=version+1 WHERE id=? AND status='OPEN' AND version=?`).bind(characterId,presentationId,at,input.sessionId,input.expectedVersion),
      new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_ONBOARDING_COMMITTED","pinoria_self",selfId,{sessionId:input.sessionId,grantId:grant.id,attempt:grant.attempt,setId:set.id,setVersion:set.version,characterId,presentationId,loadoutVersion},{type:"user",id:input.committedByUserId},at)),
      this.db.prepare(`INSERT INTO pinoria_presence_projection_stream(center_id,stream_kind,presence_event_id,pinoria_self_id,source_type,source_id,occurred_at,created_at)
        SELECT v.center_id,'RECONCILE_REQUIRED',NULL,?, 'STUDENT_VISIT',v.id,?,? FROM student_visits v JOIN person_student_profile_links l ON l.student_profile_id=v.student_profile_id JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE ps.id=? AND v.center_id=? AND v.checked_out_at IS NULL`).bind(selfId,at,at,selfId,centerId),
      this.db.prepare(`INSERT INTO pinoria_presence_projection_stream(center_id,stream_kind,presence_event_id,pinoria_self_id,source_type,source_id,occurred_at,created_at)
        SELECT t.center_id,'RECONCILE_REQUIRED',NULL,?, 'TIMEKEEPING_SESSION',t.id,?,? FROM workforce_timekeeping_sessions t JOIN person_staff_member_links l ON l.staff_member_id=t.staff_member_id JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE ps.id=? AND t.center_id=? AND t.status='OPEN'`).bind(selfId,at,at,selfId,centerId),
    );
    try{await new D1AtomicWriter(this.db).commit(statements);}catch(error){const raced=await replay<OnboardingCommitResult>(this.db,COMMIT_SCOPE,input);if(raced)return raced;const converged=await this.committedResult(input.sessionId);if(converged)return converged;mapPersistence(error);}
    const committed=await this.committedResult(input.sessionId);if(!committed)conflict("Onboarding commit did not converge");return committed;
  }

  async preview(centerId:CanonicalId<"center">){
    const row=await this.db.prepare(`SELECT s.id,g.pinoria_self_id
      FROM pinoria_onboarding_sessions s
      JOIN pinoria_onboarding_grants g ON g.id=s.grant_id
      WHERE s.center_id=? AND s.status='OPEN' AND g.status='AVAILABLE' AND s.selected_set_id IS NOT NULL AND s.selected_set_version IS NOT NULL AND s.expires_at>?
      ORDER BY s.opened_at DESC,s.id DESC LIMIT 1`).bind(centerId,this.clock().toISOString()).first<{id:string;pinoria_self_id:string}>();
    if(!row)return null;
    const session=await this.session(parseCanonicalId<"pinoria_onboarding_session">(row.id));
    return{sessionId:session.id,pinoriaSelfId:session.pinoriaSelfId,displayName:await this.displayName(session.pinoriaSelfId),selectedSet:session.selectionStale?null:session.selectedSet,selectedSetVersion:session.selectedSetVersion,selectionStale:session.selectionStale,expiresAt:session.expiresAt};
  }

  async session(id:CanonicalId<"pinoria_onboarding_session">):Promise<OnboardingSessionProjection>{
    const row=await this.sessionRow(id),grant=await this.db.prepare(`SELECT pinoria_self_id FROM pinoria_onboarding_grants WHERE id=?`).bind(row.grant_id).first<{pinoria_self_id:string}>();if(!grant)notFound("Onboarding grant not found");
    let selected:StarterSetProjection|null=null,selectionStale=false;
    if(row.selected_set_id){
      try{
        selected=await this.starterSet(parseCanonicalId<"pinoria_ward_set">(row.selected_set_id),undefined,true);
        selectionStale=row.selected_set_version!==selected.version;
      }catch(error){
        if(error instanceof DomainError)selectionStale=true;else throw error;
      }
    }
    return{id,grantId:parseCanonicalId<"pinoria_onboarding_grant">(row.grant_id),pinoriaSelfId:parseCanonicalId<"pinoria_self">(grant.pinoria_self_id),centerId:parseCanonicalId<"center">(row.center_id),status:row.status,selectedSet:selected,selectedSetVersion:row.selected_set_version,selectionStale,openedAt:row.opened_at,expiresAt:row.expires_at,characterId:row.character_id?parseCanonicalId<"pinoria_character">(row.character_id):null,presentationId:row.presentation_id,committedAt:row.committed_at,version:row.version};
  }

  private async starterSet(setId:CanonicalId<"pinoria_ward_set">,expectedVersion?:number,requireBinding=true):Promise<StarterSetProjection>{
    const row=await this.db.prepare(`SELECT s.id,s.display_name,s.webm_asset_key,s.status,s.version,b.status binding_status FROM pinoria_ward_sets s LEFT JOIN pinoria_onboarding_set_bindings b ON b.set_id=s.id WHERE s.id=?`).bind(setId).first<SetRow>();
    if(!row)notFound("Ward Set not found");if(row.status!=="ACTIVE")starterInvalid("Starter Set must be ACTIVE");if(requireBinding&&row.binding_status!=="ENABLED")starterInvalid("Starter Set is not enabled for onboarding");if(expectedVersion!==undefined&&row.version!==expectedVersion)stale();
    const members=(await this.db.prepare(`SELECT v.id variant_id,v.display_name variant_name,w.slot,v.asset_key,v.render_mode,v.render_metadata_json,v.status variant_status,w.status wearable_status,m.sort_order FROM pinoria_ward_set_members m JOIN pinoria_wearable_variants v ON v.id=m.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE m.set_id=? ORDER BY m.sort_order,v.id`).bind(setId).all<SetMemberRow>()).results;
    if(!members.length)starterInvalid("Starter Set must contain members");const slots=emptySlots(),projected:StarterSetMember[]=[];
    for(const member of members){if(member.variant_status!=="ACTIVE"||member.wearable_status!=="ACTIVE")starterInvalid("Starter Set members must be ACTIVE");const slot=canonicalSlot(member.slot);if(slot){if(slots[slot])starterInvalid(`Starter Set contains duplicate equip slot ${slot}`);slots[slot]=parseCanonicalId<"pinoria_wearable_variant">(member.variant_id);}projected.push({variantId:parseCanonicalId<"pinoria_wearable_variant">(member.variant_id),displayName:member.variant_name,slot,assetKey:member.asset_key,renderMode:member.render_mode,renderMetadata:parseObject(member.render_metadata_json),sortOrder:member.sort_order});}
    for(const required of ["HEAD/HAIR","FACE","OUTFIT"] as const)if(!slots[required])starterInvalid(`Starter Set requires ${required}`);
    return{id:setId,displayName:row.display_name,version:row.version,webmAssetKey:row.webm_asset_key,members:projected,slots};
  }

  private async availableGrant(selfId:CanonicalId<"pinoria_self">){return this.db.prepare(`SELECT id,pinoria_self_id,attempt,status,reason,granted_at,consumed_at,revoked_at FROM pinoria_onboarding_grants WHERE pinoria_self_id=? AND status='AVAILABLE'`).bind(selfId).first<GrantRow>();}
  private async sessionRow(id:CanonicalId<"pinoria_onboarding_session">){const row=await this.db.prepare(`SELECT id,grant_id,center_id,selected_set_id,selected_set_version,status,opened_by_user_id,opened_at,expires_at,character_id,presentation_id,committed_at,version FROM pinoria_onboarding_sessions WHERE id=?`).bind(id).first<SessionRow>();if(!row)notFound("Onboarding session not found");return row;}
  private requireOpen(row:SessionRow){if(row.status!=="OPEN")conflict("Onboarding session is not open");if(Date.parse(row.expires_at)<=this.clock().valueOf())conflict("Onboarding session expired");}
  private async requireSelf(id:CanonicalId<"pinoria_self">){const row=await this.db.prepare(`SELECT status FROM pinoria_selfs WHERE id=?`).bind(id).first<{status:string}>();if(!row)notFound("Pinoria Self not found");if(row.status!=="ACTIVE")conflict("Pinoria Self is archived");}
  private async requirePresence(selfId:CanonicalId<"pinoria_self">,centerId:CanonicalId<"center">){const row=await this.db.prepare(`SELECT 1 present WHERE EXISTS(SELECT 1 FROM student_visits v JOIN person_student_profile_links l ON l.student_profile_id=v.student_profile_id JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE ps.id=? AND v.center_id=? AND v.checked_out_at IS NULL) OR EXISTS(SELECT 1 FROM workforce_timekeeping_sessions t JOIN person_staff_member_links l ON l.staff_member_id=t.staff_member_id JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE ps.id=? AND t.center_id=? AND t.status='OPEN')`).bind(selfId,centerId,selfId,centerId).first<{present:number}>();if(!row)conflict("Recipient must be present in this Center to run onboarding");}
  private async displayName(selfId:CanonicalId<"pinoria_self">){const row=await this.db.prepare(`SELECT COALESCE(sm.display_label,sp.display_name) display_name FROM pinoria_selfs ps LEFT JOIN person_staff_member_links sl ON sl.person_id=ps.person_id LEFT JOIN workforce_staff_members sm ON sm.id=sl.staff_member_id LEFT JOIN person_student_profile_links pl ON pl.person_id=ps.person_id LEFT JOIN student_profile_identity_view sp ON sp.id=pl.student_profile_id WHERE ps.id=?`).bind(selfId).first<{display_name:string|null}>();return row?.display_name??"Pinoria";}

  private async committedResult(sessionId:CanonicalId<"pinoria_onboarding_session">):Promise<OnboardingCommitResult|null>{const row=await this.db.prepare(`SELECT s.id session_id,s.grant_id,g.pinoria_self_id,s.character_id,s.presentation_id,s.selected_set_id,s.selected_set_version,s.committed_at,l.version loadout_version,COALESCE((SELECT json_group_object(ls.slot,ls.variant_id) FROM pinoria_character_loadout_slots ls WHERE ls.character_id=s.character_id),'{}') slots_json FROM pinoria_onboarding_sessions s JOIN pinoria_onboarding_grants g ON g.id=s.grant_id JOIN pinoria_character_loadouts l ON l.character_id=s.character_id WHERE s.id=? AND s.status='COMMITTED'`).bind(sessionId).first<{session_id:string;grant_id:string;pinoria_self_id:string;character_id:string;presentation_id:string;selected_set_id:string;selected_set_version:number;committed_at:string;loadout_version:number;slots_json:string}>();if(!row)return null;return{sessionId,grantId:parseCanonicalId<"pinoria_onboarding_grant">(row.grant_id),pinoriaSelfId:parseCanonicalId<"pinoria_self">(row.pinoria_self_id),characterId:parseCanonicalId<"pinoria_character">(row.character_id),presentationId:row.presentation_id,setId:parseCanonicalId<"pinoria_ward_set">(row.selected_set_id),setVersion:row.selected_set_version,version:row.loadout_version,slots:slotsFromJson(row.slots_json),committedAt:row.committed_at};}
}

function projectGrant(row:GrantRow):OnboardingGrantProjection{return{id:parseCanonicalId<"pinoria_onboarding_grant">(row.id),pinoriaSelfId:parseCanonicalId<"pinoria_self">(row.pinoria_self_id),attempt:row.attempt,status:row.status,reason:row.reason,grantedAt:row.granted_at,consumedAt:row.consumed_at,revokedAt:row.revoked_at};}
function emptySlots():Record<Slot,CanonicalId<"pinoria_wearable_variant">|null>{return{"HEAD/HAIR":null,FACE:null,HEADWEAR:null,OUTFIT:null,BACK:null,AURA_BACK:null,AURA_GROUND:null,PATH_MARK:null};}
function canonicalSlot(value:string|null):Slot|null{const slot=value==="WINGS"?"BACK":value;return SLOT_NAMES.includes(slot as Slot)?slot as Slot:null;}
function slotsFromJson(value:string){const out=emptySlots(),raw=parseObject(value);for(const slot of SLOT_NAMES){const v=raw[slot];out[slot]=typeof v==="string"?parseCanonicalId<"pinoria_wearable_variant">(v):null;}return out;}
function characterConfig(set:StarterSetProjection){const bySlot=new Map(set.members.filter(item=>item.slot).map(item=>[item.slot!,item.assetKey]));return{hair:bySlot.get("HEAD/HAIR"),face:bySlot.get("FACE"),outfit:bySlot.get("OUTFIT"),...(bySlot.get("BACK")?{back:bySlot.get("BACK")}:{})};}
function parseObject(value:string):Record<string,unknown>{const parsed=JSON.parse(value) as unknown;if(!parsed||typeof parsed!=="object"||Array.isArray(parsed))return{};return parsed as Record<string,unknown>;}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function notFound(message:string):never{throw new DomainError({code:ErrorCode.NotFound,message,category:"not_found",httpStatus:404});}
function conflict(message:string):never{throw new DomainError({code:ErrorCode.Conflict,message,category:"conflict",httpStatus:409});}
function starterInvalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400,details:{reason:"PINORIA_ONBOARDING_STARTER_SET_INVALID"}});}
function grantUnavailable():never{throw new DomainError({code:ErrorCode.Conflict,message:"Pinoria onboarding grant is unavailable",category:"conflict",httpStatus:409,details:{reason:"PINORIA_ONBOARDING_GRANT_UNAVAILABLE"}});}
function stale():never{throw new DomainError({code:ErrorCode.Conflict,message:"Pinoria onboarding state changed before this command could commit",category:"conflict",httpStatus:409,details:{reason:"PINORIA_ONBOARDING_STALE"}});}
function mapPersistence(error:unknown):never{const value=String(error);if(value.includes("PINORIA_WARDROBE")||value.includes("PINORIA_CHARACTER"))conflict("Pinoria onboarding conflicted with current character or Ward state");if(value.includes("UNIQUE constraint failed"))stale();throw error;}
