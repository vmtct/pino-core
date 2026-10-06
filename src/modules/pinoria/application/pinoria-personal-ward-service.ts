import type {RequestContext} from "../../../app/request-context";
import {AuditRepository} from "../../../platform/audit/audit-repository";
import {createAuditEvent} from "../../../platform/audit/audit-factory";
import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import {createCanonicalId,parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {D1AtomicWriter} from "../../../platform/persistence/atomic-writer";
import {canonicalWardrobeSlot,PINORIA_WARDROBE_SLOTS,type PinoriaWardrobeSlot} from "./pinoria-wardrobe-service";

const GRANT_SCOPE="pinoria.ward.subject.grant";
const REVOKE_SCOPE="pinoria.ward.subject.revoke";
const SETUP_SCOPE="pinoria.ward.subject.setup.apply";
const HASH=/^[0-9a-f]{64}$/;
export const PINORIA_RELIC_SLOTS=["1","2","3","4","5","6","7","8"] as const;
export type PinoriaRelicSlot=(typeof PINORIA_RELIC_SLOTS)[number];
type SelfId=CanonicalId<"pinoria_self">;
type CharacterId=CanonicalId<"pinoria_character">;
type VariantId=CanonicalId<"pinoria_wearable_variant">;
type RelicId=CanonicalId<"pinoria_relic">;
type ItemKind="VARIANT"|"RELIC";
type CharacterSlots=Record<PinoriaWardrobeSlot,VariantId|null>;
type RelicSlots=Record<PinoriaRelicSlot,RelicId|null>;
interface ReplayEvidence{idempotencyKeyHash:string;requestFingerprint:string}
interface SubjectRow{self_id:string;person_id:string;student_id:string|null;student_name:string|null;staff_id:string|null;staff_name:string|null;character_id:string|null;variant_count:number;relic_count:number;character_equipped:number;relic_equipped:number}
interface CharacterRow{id:string;student_profile_id:string|null;pinoria_self_id:string|null}
interface CharacterLoadoutRow{version:number;last_command_key_hash:string}
interface RelicLoadoutRow{version:number;last_command_key_hash:string}
interface OwnershipRow{status:"OWNED"|"REVOKED";version:number;acquisition_provenance:string;source_reference:string;acquired_at:string;revoked_at:string|null;revoke_reason:string|null}
interface CatalogVariantRow{id:string;variant_key:string;display_name:string;render_mode:"LAYER"|"STANDALONE"|"WEBM";asset_key:string|null;poster_asset_key:string|null;render_metadata_json:string;wearable_id:string;wearable_name:string;item_type:"WEARABLE"|"ACCESSORY";wearable_kind:string|null;slot:PinoriaWardrobeSlot|"WINGS"|null;rarity_stars:number;collection_key:string|null}
interface CatalogRelicRow{id:string;relic_key:string;display_name:string;metadata_json:string}
interface OwnedVariantRow extends Omit<CatalogVariantRow,"id"|"wearable_id"|"wearable_name">{variant_id:string;wearable_name:string;status:"OWNED"|"REVOKED";version:number;acquisition_provenance:string;source_reference:string;acquired_at:string;revoked_at:string|null;revoke_reason:string|null}
interface OwnedRelicRow{relic_id:string;relic_key:string;display_name:string;metadata_json:string;status:"OWNED"|"REVOKED";version:number;acquisition_provenance:string;source_reference:string;acquired_at:string;revoked_at:string|null;revoke_reason:string|null}
type GrantResult={pinoriaSelfId:SelfId;kind:ItemKind;itemId:string;action:"NOOP"|"GRANT"|"RESTORE";version:number;studentProfileId:CanonicalId<"student_profile">|null;learnerWardrobeVersion:number|null};
type RevokeResult={pinoriaSelfId:SelfId;kind:ItemKind;itemId:string;action:"REVOKE";version:number;studentProfileId:CanonicalId<"student_profile">|null;learnerWardrobeVersion:number|null};
type SetupResult={pinoriaSelfId:SelfId;character:{characterId:CharacterId;version:number;slots:CharacterSlots};relic:{version:number;slots:RelicSlots}};
export interface PersonalWardGrantInput extends ReplayEvidence{pinoriaSelfId:SelfId;kind:ItemKind;itemId:string;sourceReference:string;actorUserId:CanonicalId<"access_user">}
export interface PersonalWardRevokeInput extends ReplayEvidence{pinoriaSelfId:SelfId;kind:ItemKind;itemId:string;reason:string;actorUserId:CanonicalId<"access_user">}
export interface PersonalWardSetupInput extends ReplayEvidence{pinoriaSelfId:SelfId;expectedCharacterVersion:number;characterSlots:CharacterSlots;expectedRelicVersion:number;relicSlots:RelicSlots;actorUserId:CanonicalId<"access_user">}

export class PinoriaPersonalWardService{
  constructor(private readonly db:D1Database,private readonly clock:()=>Date=()=>new Date()){}

  async subjects(){
    const rows=(await this.db.prepare(`SELECT ps.id self_id,ps.person_id,sp.id student_id,sp.display_name student_name,sm.id staff_id,sm.display_label staff_name,c.id character_id,
      COALESCE((SELECT COUNT(*) FROM pinoria_self_ward_variant_ownership o WHERE o.pinoria_self_id=ps.id AND o.status='OWNED'),0) variant_count,
      COALESCE((SELECT COUNT(*) FROM pinoria_self_relic_ownership o WHERE o.pinoria_self_id=ps.id AND o.status='OWNED'),0) relic_count,
      COALESCE((SELECT COUNT(*) FROM pinoria_character_loadout_slots s WHERE s.character_id=c.id),0) character_equipped,
      COALESCE((SELECT COUNT(*) FROM pinoria_character_relic_loadout_slots s WHERE s.character_id=c.id),0) relic_equipped
      FROM pinoria_selfs ps
      LEFT JOIN person_student_profile_links sl ON sl.person_id=ps.person_id LEFT JOIN student_profiles sp ON sp.id=sl.student_profile_id
      LEFT JOIN person_staff_member_links wl ON wl.person_id=ps.person_id LEFT JOIN workforce_staff_members sm ON sm.id=wl.staff_member_id
      LEFT JOIN pinoria_characters c ON c.pinoria_self_id=ps.id
      WHERE ps.status='ACTIVE' AND ((sp.id IS NOT NULL AND sp.status='ACTIVE') OR (sm.id IS NOT NULL AND lower(sm.status)='active'))
      ORDER BY COALESCE(sp.display_name,sm.display_label),ps.id`).all<SubjectRow>()).results;
    return{subjects:rows.map(row=>this.projectSubject(row))};
  }

  async catalog(){
    const variants=(await this.db.prepare(`SELECT v.id,v.variant_key,v.display_name,v.render_mode,v.asset_key,v.poster_asset_key,v.render_metadata_json,w.id wearable_id,w.display_name wearable_name,w.item_type,w.wearable_kind,w.slot,w.rarity_stars,w.collection_key
      FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id
      WHERE v.status='ACTIVE' AND w.status='ACTIVE' ORDER BY w.item_type,w.display_name,v.display_name,v.id`).all<CatalogVariantRow>()).results;
    const relics=(await this.db.prepare(`SELECT id,relic_key,display_name,metadata_json FROM pinoria_relics WHERE status='ACTIVE' ORDER BY display_name,id`).all<CatalogRelicRow>()).results;
    return{variants:variants.map(row=>({id:parseCanonicalId<"pinoria_wearable_variant">(row.id),key:row.variant_key,displayName:row.display_name,itemType:row.item_type,wearableKind:row.wearable_kind,slot:row.slot?canonicalWardrobeSlot(row.slot):null,rarityStars:Number(row.rarity_stars),collectionKey:row.collection_key,wearable:{id:parseCanonicalId<"pinoria_wearable_item">(row.wearable_id),displayName:row.wearable_name},render:{mode:row.render_mode,assetKey:row.asset_key,posterAssetKey:row.poster_asset_key,metadata:JSON.parse(row.render_metadata_json) as unknown}})),
      relics:relics.map(row=>({id:parseCanonicalId<"pinoria_relic">(row.id),key:row.relic_key,displayName:row.display_name,metadata:JSON.parse(row.metadata_json) as unknown}))};
  }

  async detail(pinoriaSelfId:SelfId){
    const subject=await this.subject(pinoriaSelfId);const character=await this.character(pinoriaSelfId);
    const variants=(await this.db.prepare(`SELECT o.variant_id,o.status,o.version,o.acquisition_provenance,o.source_reference,o.acquired_at,o.revoked_at,o.revoke_reason,
      v.variant_key,v.display_name,v.render_mode,v.asset_key,v.poster_asset_key,v.render_metadata_json,w.display_name wearable_name,w.item_type,w.wearable_kind,w.slot,w.rarity_stars,w.collection_key
      FROM pinoria_self_ward_variant_ownership o JOIN pinoria_wearable_variants v ON v.id=o.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id
      WHERE o.pinoria_self_id=? ORDER BY o.status,w.item_type,w.display_name,v.display_name`).bind(pinoriaSelfId).all<OwnedVariantRow>()).results;
    const relics=(await this.db.prepare(`SELECT o.relic_id,o.status,o.version,o.acquisition_provenance,o.source_reference,o.acquired_at,o.revoked_at,o.revoke_reason,r.relic_key,r.display_name,r.metadata_json
      FROM pinoria_self_relic_ownership o JOIN pinoria_relics r ON r.id=o.relic_id WHERE o.pinoria_self_id=? ORDER BY o.status,r.display_name`).bind(pinoriaSelfId).all<OwnedRelicRow>()).results;
    return{subject,character:character?{id:parseCanonicalId<"pinoria_character">(character.id),loadout:await this.characterLoadout(parseCanonicalId(character.id)),relicLoadout:await this.relicLoadout(parseCanonicalId(character.id))}:null,
      variantOwnership:variants.map(row=>({id:parseCanonicalId<"pinoria_wearable_variant">(row.variant_id),key:row.variant_key,displayName:row.display_name,itemType:row.item_type,wearableKind:row.wearable_kind,slot:row.slot?canonicalWardrobeSlot(row.slot):null,rarityStars:Number(row.rarity_stars),collectionKey:row.collection_key,render:{mode:row.render_mode,assetKey:row.asset_key,posterAssetKey:row.poster_asset_key,metadata:JSON.parse(row.render_metadata_json) as unknown},ownership:{status:row.status,version:Number(row.version),provenance:row.acquisition_provenance,sourceReference:row.source_reference,acquiredAt:row.acquired_at,revokedAt:row.revoked_at,revokeReason:row.revoke_reason}})),
      relicOwnership:relics.map(row=>({id:parseCanonicalId<"pinoria_relic">(row.relic_id),key:row.relic_key,displayName:row.display_name,metadata:JSON.parse(row.metadata_json) as unknown,ownership:{status:row.status,version:Number(row.version),provenance:row.acquisition_provenance,sourceReference:row.source_reference,acquiredAt:row.acquired_at,revokedAt:row.revoked_at,revokeReason:row.revoke_reason}}))};
  }

  async grant(context:RequestContext,input:PersonalWardGrantInput){
    validateReplay(input);const replayed=await this.replay<GrantResult>(GRANT_SCOPE,input);if(replayed)return replayed;
    await this.requireSelf(input.pinoriaSelfId);const source=bounded(input.sourceReference,160,"sourceReference");const at=this.clock().toISOString();
    const row=await this.ownership(input.pinoriaSelfId,input.kind,input.itemId);await this.requireCatalog(input.kind,input.itemId);
    if(row?.status==="OWNED"){const result:GrantResult={pinoriaSelfId:input.pinoriaSelfId,kind:input.kind,itemId:input.itemId,action:"NOOP",version:row.version,studentProfileId:null,learnerWardrobeVersion:null};await new D1AtomicWriter(this.db).commit([this.receipt(GRANT_SCOPE,input,input.pinoriaSelfId,result,at)]);return result;}
    const learner=input.kind==="VARIANT"?await this.activeLearner(input.pinoriaSelfId):null;
    const wardrobeVersion=learner?await this.learnerWardrobeVersion(learner):null;
    const nextWardrobeVersion=learner?(wardrobeVersion??0)+1:null;
    const version=(row?.version??0)+1,action:"GRANT"|"RESTORE"=row?"RESTORE":"GRANT",result:GrantResult={pinoriaSelfId:input.pinoriaSelfId,kind:input.kind,itemId:input.itemId,action,version,studentProfileId:learner,learnerWardrobeVersion:nextWardrobeVersion};
    const statements:D1PreparedStatement[]=[];
    if(learner)statements.push(this.learnerWardrobeStateMutation(learner,wardrobeVersion??0,nextWardrobeVersion!,at));
    if(input.kind==="VARIANT"){
      const id=parseCanonicalId<"pinoria_wearable_variant">(input.itemId);
      statements.push(row?this.db.prepare(`UPDATE pinoria_self_ward_variant_ownership SET status='OWNED',revoked_by_user_id=NULL,revoked_at=NULL,revoke_reason=NULL,updated_at=?,version=version+1 WHERE pinoria_self_id=? AND variant_id=? AND status='REVOKED' AND version=?`).bind(at,input.pinoriaSelfId,id,row.version):this.db.prepare(`INSERT INTO pinoria_self_ward_variant_ownership(pinoria_self_id,variant_id,status,acquisition_provenance,source_reference,granted_by_user_id,acquired_at,updated_at,version) VALUES(?,?,'OWNED','STAFF_GRANT',?,?,?,?,1)`).bind(input.pinoriaSelfId,id,source,input.actorUserId,at,at));
      statements.push(this.db.prepare(`INSERT INTO pinoria_self_ward_variant_events(id,pinoria_self_id,variant_id,action,actor_user_id,source_reference,reason,resulting_version,occurred_at) VALUES(?,?,?,?,?,?,NULL,?,?)`).bind(createCanonicalId(),input.pinoriaSelfId,id,action,input.actorUserId,source,version,at));
    }else{
      const id=parseCanonicalId<"pinoria_relic">(input.itemId);
      statements.push(row?this.db.prepare(`UPDATE pinoria_self_relic_ownership SET status='OWNED',revoked_by_user_id=NULL,revoked_at=NULL,revoke_reason=NULL,updated_at=?,version=version+1 WHERE pinoria_self_id=? AND relic_id=? AND status='REVOKED' AND version=?`).bind(at,input.pinoriaSelfId,id,row.version):this.db.prepare(`INSERT INTO pinoria_self_relic_ownership(pinoria_self_id,relic_id,status,acquisition_provenance,source_reference,granted_by_user_id,acquired_at,updated_at,version) VALUES(?,?,'OWNED','STAFF_GRANT',?,?,?,?,1)`).bind(input.pinoriaSelfId,id,source,input.actorUserId,at,at));
      statements.push(this.db.prepare(`INSERT INTO pinoria_self_relic_events(id,pinoria_self_id,relic_id,action,actor_user_id,source_reference,reason,resulting_version,occurred_at) VALUES(?,?,?,?,?,?,NULL,?,?)`).bind(createCanonicalId(),input.pinoriaSelfId,id,action,input.actorUserId,source,version,at));
    }
    statements.push(new AuditRepository(this.db).prepareAppend(createAuditEvent(context,action==="RESTORE"?"PINORIA_PERSONAL_WARD_ITEM_RESTORED":"PINORIA_PERSONAL_WARD_ITEM_GRANTED","pinoria_self",input.pinoriaSelfId,{kind:input.kind,itemId:input.itemId,sourceReference:source,version,idempotencyKeyHash:input.idempotencyKeyHash},undefined,at)),this.receipt(GRANT_SCOPE,input,input.pinoriaSelfId,result,at));
    try{await new D1AtomicWriter(this.db).commit(statements);return result;}catch(error){const raced=await this.replay<GrantResult>(GRANT_SCOPE,input);if(raced)return raced;mapPersistence(error);}
  }

  async revoke(context:RequestContext,input:PersonalWardRevokeInput){
    validateReplay(input);const replayed=await this.replay<RevokeResult>(REVOKE_SCOPE,input);if(replayed)return replayed;await this.requireSelf(input.pinoriaSelfId);
    const reason=bounded(input.reason,240,"reason"),row=await this.ownership(input.pinoriaSelfId,input.kind,input.itemId);if(!row||row.status!=="OWNED")revocationConflict("Item is not currently owned");
    if(await this.isEquipped(input.pinoriaSelfId,input.kind,input.itemId))revocationConflict("Unequip this item before revoking ownership");
    const at=this.clock().toISOString(),learner=input.kind==="VARIANT"?await this.activeLearner(input.pinoriaSelfId):null,wardrobeVersion=learner?await this.learnerWardrobeVersion(learner):null,nextWardrobeVersion=learner?(wardrobeVersion??0)+1:null,version=row.version+1,result:RevokeResult={pinoriaSelfId:input.pinoriaSelfId,kind:input.kind,itemId:input.itemId,action:"REVOKE",version,studentProfileId:learner,learnerWardrobeVersion:nextWardrobeVersion};const statements:D1PreparedStatement[]=[];
    if(learner)statements.push(this.learnerWardrobeStateMutation(learner,wardrobeVersion??0,nextWardrobeVersion!,at));
    if(input.kind==="VARIANT"){
      const id=parseCanonicalId<"pinoria_wearable_variant">(input.itemId);statements.push(this.db.prepare(`UPDATE pinoria_self_ward_variant_ownership SET status='REVOKED',revoked_by_user_id=?,revoked_at=?,revoke_reason=?,updated_at=?,version=version+1 WHERE pinoria_self_id=? AND variant_id=? AND status='OWNED' AND version=?`).bind(input.actorUserId,at,reason,at,input.pinoriaSelfId,id,row.version),this.db.prepare(`INSERT INTO pinoria_self_ward_variant_events(id,pinoria_self_id,variant_id,action,actor_user_id,source_reference,reason,resulting_version,occurred_at) VALUES(?,?,?,'REVOKE',?,NULL,?,?,?)`).bind(createCanonicalId(),input.pinoriaSelfId,id,input.actorUserId,reason,version,at));
    }else{
      const id=parseCanonicalId<"pinoria_relic">(input.itemId);statements.push(this.db.prepare(`UPDATE pinoria_self_relic_ownership SET status='REVOKED',revoked_by_user_id=?,revoked_at=?,revoke_reason=?,updated_at=?,version=version+1 WHERE pinoria_self_id=? AND relic_id=? AND status='OWNED' AND version=?`).bind(input.actorUserId,at,reason,at,input.pinoriaSelfId,id,row.version),this.db.prepare(`INSERT INTO pinoria_self_relic_events(id,pinoria_self_id,relic_id,action,actor_user_id,source_reference,reason,resulting_version,occurred_at) VALUES(?,?,?,'REVOKE',?,NULL,?,?,?)`).bind(createCanonicalId(),input.pinoriaSelfId,id,input.actorUserId,reason,version,at));
    }
    statements.push(new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_PERSONAL_WARD_ITEM_REVOKED","pinoria_self",input.pinoriaSelfId,{kind:input.kind,itemId:input.itemId,reason,version,idempotencyKeyHash:input.idempotencyKeyHash},undefined,at)),this.receipt(REVOKE_SCOPE,input,input.pinoriaSelfId,result,at));
    try{await new D1AtomicWriter(this.db).commit(statements);return result;}catch(error){const raced=await this.replay<RevokeResult>(REVOKE_SCOPE,input);if(raced)return raced;mapPersistence(error);}
  }

  async applySetup(context:RequestContext,input:PersonalWardSetupInput){
    validateReplay(input);validateVersion(input.expectedCharacterVersion);validateVersion(input.expectedRelicVersion);validateCharacterSlots(input.characterSlots);validateRelicSlots(input.relicSlots);
    const replayed=await this.replay<SetupResult>(SETUP_SCOPE,input);if(replayed)return replayed;await this.requireSelf(input.pinoriaSelfId);const character=await this.character(input.pinoriaSelfId);if(!character)characterRequired();
    const characterId=parseCanonicalId<"pinoria_character">(character.id),currentCharacter=await this.characterLoadoutRow(characterId),currentRelic=await this.relicLoadoutRow(characterId),characterVersion=Number(currentCharacter?.version??0),relicVersion=Number(currentRelic?.version??0);
    if(characterVersion!==input.expectedCharacterVersion||relicVersion!==input.expectedRelicVersion)stale();
    for(const slot of PINORIA_WARDROBE_SLOTS)await this.validateVariant(input.pinoriaSelfId,input.characterSlots[slot],slot);
    const relicIds=PINORIA_RELIC_SLOTS.map(slot=>input.relicSlots[slot]).filter((id):id is RelicId=>Boolean(id));if(new Set(relicIds).size!==relicIds.length)invalid("A Relic can occupy only one Relic slot");for(const id of relicIds)await this.validateRelic(input.pinoriaSelfId,id);
    const nextCharacterVersion=characterVersion+1,nextRelicVersion=relicVersion+1,at=this.clock().toISOString();
    const result:SetupResult={pinoriaSelfId:input.pinoriaSelfId,character:{characterId,version:nextCharacterVersion,slots:copyCharacterSlots(input.characterSlots)},relic:{version:nextRelicVersion,slots:copyRelicSlots(input.relicSlots)}};
    const statements:D1PreparedStatement[]=[];
    statements.push(currentCharacter?this.db.prepare(`UPDATE pinoria_character_loadouts SET last_command_key_hash=?,updated_at=?,version=version+1 WHERE character_id=? AND pinoria_self_id=? AND version=?`).bind(input.idempotencyKeyHash,at,characterId,input.pinoriaSelfId,characterVersion):this.db.prepare(`INSERT INTO pinoria_character_loadouts(character_id,student_profile_id,pinoria_self_id,last_command_key_hash,version,created_at,updated_at) VALUES(?,?,?,?,1,?,?)`).bind(characterId,character.student_profile_id,input.pinoriaSelfId,input.idempotencyKeyHash,at,at));
    statements.push(currentRelic?this.db.prepare(`UPDATE pinoria_character_relic_loadouts SET last_command_key_hash=?,updated_at=?,version=version+1 WHERE character_id=? AND pinoria_self_id=? AND version=?`).bind(input.idempotencyKeyHash,at,characterId,input.pinoriaSelfId,relicVersion):this.db.prepare(`INSERT INTO pinoria_character_relic_loadouts(character_id,pinoria_self_id,last_command_key_hash,version,created_at,updated_at) VALUES(?,?,?,1,?,?)`).bind(characterId,input.pinoriaSelfId,input.idempotencyKeyHash,at,at));
    statements.push(this.receipt(SETUP_SCOPE,input,characterId,result,at));
    if(currentCharacter)statements.push(this.db.prepare(`DELETE FROM pinoria_character_loadout_slots WHERE character_id=?`).bind(characterId));
    if(currentRelic)statements.push(this.db.prepare(`DELETE FROM pinoria_character_relic_loadout_slots WHERE character_id=?`).bind(characterId));
    for(const slot of PINORIA_WARDROBE_SLOTS){const id=input.characterSlots[slot];if(id)statements.push(this.db.prepare(`INSERT INTO pinoria_character_loadout_slots(character_id,slot,variant_id,loadout_version) VALUES(?,?,?,?)`).bind(characterId,slot,id,nextCharacterVersion));}
    for(const slot of PINORIA_RELIC_SLOTS){const id=input.relicSlots[slot];if(id)statements.push(this.db.prepare(`INSERT INTO pinoria_character_relic_loadout_slots(character_id,slot_index,relic_id,loadout_version) VALUES(?,?,?,?)`).bind(characterId,Number(slot),id,nextRelicVersion));}
    statements.push(
      this.db.prepare(`INSERT INTO pinoria_presence_projection_stream(center_id,stream_kind,presence_event_id,pinoria_self_id,source_type,source_id,occurred_at,created_at) SELECT v.center_id,'RECONCILE_REQUIRED',NULL,?,'STUDENT_VISIT',v.id,?,? FROM student_visits v JOIN person_student_profile_links l ON l.student_profile_id=v.student_profile_id JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE ps.id=? AND v.checked_out_at IS NULL`).bind(input.pinoriaSelfId,at,at,input.pinoriaSelfId),
      this.db.prepare(`INSERT INTO pinoria_presence_projection_stream(center_id,stream_kind,presence_event_id,pinoria_self_id,source_type,source_id,occurred_at,created_at) SELECT t.center_id,'RECONCILE_REQUIRED',NULL,?,'TIMEKEEPING_SESSION',t.id,?,? FROM workforce_timekeeping_sessions t JOIN person_staff_member_links l ON l.staff_member_id=t.staff_member_id JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE ps.id=? AND t.status='OPEN'`).bind(input.pinoriaSelfId,at,at,input.pinoriaSelfId),
      this.db.prepare(`INSERT INTO pinoria_house_projection_stream(center_id,stream_kind,house_event_id,student_profile_id,visit_id,character_id,occurred_at,payload_json,created_at) SELECT v.center_id,'RECONCILE_REQUIRED',NULL,v.student_profile_id,v.id,?, ?,json_object('reason','LOADOUT_CHANGED','loadoutVersion',?,'slots',json(COALESCE((SELECT json_group_object(s.slot,s.variant_id) FROM pinoria_character_loadout_slots s WHERE s.character_id=?),'{}'))),? FROM student_visits v JOIN person_student_profile_links l ON l.student_profile_id=v.student_profile_id JOIN pinoria_selfs ps ON ps.person_id=l.person_id WHERE ps.id=? AND v.checked_out_at IS NULL`).bind(characterId,at,nextCharacterVersion,characterId,at,input.pinoriaSelfId),
    );
    statements.push(new AuditRepository(this.db).prepareAppend(createAuditEvent(context,"PINORIA_PERSONAL_WARD_SETUP_CHANGED","pinoria_character",characterId,{pinoriaSelfId:input.pinoriaSelfId,characterVersionBefore:characterVersion,characterVersionAfter:nextCharacterVersion,relicVersionBefore:relicVersion,relicVersionAfter:nextRelicVersion,characterSlots:input.characterSlots,relicSlots:input.relicSlots,idempotencyKeyHash:input.idempotencyKeyHash},undefined,at)));
    try{await new D1AtomicWriter(this.db).commit(statements);return result;}catch(error){const raced=await this.replay<SetupResult>(SETUP_SCOPE,input);if(raced)return raced;mapPersistence(error);}
  }

  private projectSubject(row:SubjectRow){const subjectTypes=[...(row.student_id?["STUDENT" as const]:[]),...(row.staff_id?["STAFF" as const]:[])];return{pinoriaSelfId:parseCanonicalId<"pinoria_self">(row.self_id),personId:parseCanonicalId<"person">(row.person_id),displayName:row.student_name??row.staff_name??"Pinoria Self",subjectTypes,studentProfileId:row.student_id?parseCanonicalId<"student_profile">(row.student_id):null,staffMemberId:row.staff_id?parseCanonicalId<"staff_member">(row.staff_id):null,characterId:row.character_id?parseCanonicalId<"pinoria_character">(row.character_id):null,collectionCount:Number(row.variant_count)+Number(row.relic_count),variantCount:Number(row.variant_count),relicCount:Number(row.relic_count),characterEquippedCount:Number(row.character_equipped),relicEquippedCount:Number(row.relic_equipped)};}
  private async subject(selfId:SelfId){const row=await this.db.prepare(`SELECT ps.id self_id,ps.person_id,sp.id student_id,sp.display_name student_name,sm.id staff_id,sm.display_label staff_name,c.id character_id,COALESCE((SELECT COUNT(*) FROM pinoria_self_ward_variant_ownership o WHERE o.pinoria_self_id=ps.id AND o.status='OWNED'),0) variant_count,COALESCE((SELECT COUNT(*) FROM pinoria_self_relic_ownership o WHERE o.pinoria_self_id=ps.id AND o.status='OWNED'),0) relic_count,COALESCE((SELECT COUNT(*) FROM pinoria_character_loadout_slots s WHERE s.character_id=c.id),0) character_equipped,COALESCE((SELECT COUNT(*) FROM pinoria_character_relic_loadout_slots s WHERE s.character_id=c.id),0) relic_equipped FROM pinoria_selfs ps LEFT JOIN person_student_profile_links sl ON sl.person_id=ps.person_id LEFT JOIN student_profiles sp ON sp.id=sl.student_profile_id LEFT JOIN person_staff_member_links wl ON wl.person_id=ps.person_id LEFT JOIN workforce_staff_members sm ON sm.id=wl.staff_member_id LEFT JOIN pinoria_characters c ON c.pinoria_self_id=ps.id WHERE ps.id=? AND ps.status='ACTIVE' AND ((sp.id IS NOT NULL AND sp.status='ACTIVE') OR (sm.id IS NOT NULL AND lower(sm.status)='active'))`).bind(selfId).first<SubjectRow>();if(!row)subjectUnavailable();return this.projectSubject(row);}
  private requireSelf(selfId:SelfId){return this.db.prepare(`SELECT id FROM pinoria_selfs WHERE id=? AND status='ACTIVE'`).bind(selfId).first<{id:string}>().then(row=>{if(!row)subjectUnavailable();return row;});}
  private character(selfId:SelfId){return this.db.prepare(`SELECT id,student_profile_id,pinoria_self_id FROM pinoria_characters WHERE pinoria_self_id=?`).bind(selfId).first<CharacterRow>();}
  private activeLearner(selfId:SelfId){return this.db.prepare(`SELECT s.id FROM pinoria_selfs ps JOIN person_student_profile_links l ON l.person_id=ps.person_id JOIN student_profiles s ON s.id=l.student_profile_id WHERE ps.id=? AND s.status='ACTIVE' LIMIT 1`).bind(selfId).first<{id:string}>().then(row=>row?parseCanonicalId<"student_profile">(row.id):null);}
  private learnerWardrobeVersion(studentProfileId:CanonicalId<"student_profile">){return this.db.prepare(`SELECT version FROM pinoria_wardrobe_state WHERE student_profile_id=?`).bind(studentProfileId).first<{version:number}>().then(row=>Number(row?.version??0));}
  private learnerWardrobeStateMutation(studentProfileId:CanonicalId<"student_profile">,before:number,after:number,at:string){return before===0?this.db.prepare(`INSERT INTO pinoria_wardrobe_state(student_profile_id,version,created_at,updated_at) SELECT ?,1,?,? WHERE NOT EXISTS(SELECT 1 FROM pinoria_wardrobe_state WHERE student_profile_id=?)`).bind(studentProfileId,at,at,studentProfileId):this.db.prepare(`UPDATE pinoria_wardrobe_state SET version=?,updated_at=? WHERE student_profile_id=? AND version=?`).bind(after,at,studentProfileId,before);}
  private characterLoadoutRow(characterId:CharacterId){return this.db.prepare(`SELECT version,last_command_key_hash FROM pinoria_character_loadouts WHERE character_id=?`).bind(characterId).first<CharacterLoadoutRow>();}
  private relicLoadoutRow(characterId:CharacterId){return this.db.prepare(`SELECT version,last_command_key_hash FROM pinoria_character_relic_loadouts WHERE character_id=?`).bind(characterId).first<RelicLoadoutRow>();}
  private async characterLoadout(characterId:CharacterId){const row=await this.characterLoadoutRow(characterId),slots=emptyCharacterSlots();if(row){for(const item of (await this.db.prepare(`SELECT slot,variant_id FROM pinoria_character_loadout_slots WHERE character_id=?`).bind(characterId).all<{slot:string;variant_id:string}>()).results)slots[canonicalWardrobeSlot(item.slot as PinoriaWardrobeSlot|"WINGS")]=parseCanonicalId(item.variant_id);}return{version:Number(row?.version??0),slots};}
  private async relicLoadout(characterId:CharacterId){const row=await this.relicLoadoutRow(characterId),slots=emptyRelicSlots();if(row){for(const item of (await this.db.prepare(`SELECT slot_index,relic_id FROM pinoria_character_relic_loadout_slots WHERE character_id=?`).bind(characterId).all<{slot_index:number;relic_id:string}>()).results)slots[String(item.slot_index) as PinoriaRelicSlot]=parseCanonicalId(item.relic_id);}return{version:Number(row?.version??0),slots};}
  private ownership(selfId:SelfId,kind:ItemKind,itemId:string):Promise<OwnershipRow|null>{return kind==="VARIANT"?this.db.prepare(`SELECT status,version,acquisition_provenance,source_reference,acquired_at,revoked_at,revoke_reason FROM pinoria_self_ward_variant_ownership WHERE pinoria_self_id=? AND variant_id=?`).bind(selfId,parseCanonicalId<"pinoria_wearable_variant">(itemId)).first<OwnershipRow>():this.db.prepare(`SELECT status,version,acquisition_provenance,source_reference,acquired_at,revoked_at,revoke_reason FROM pinoria_self_relic_ownership WHERE pinoria_self_id=? AND relic_id=?`).bind(selfId,parseCanonicalId<"pinoria_relic">(itemId)).first<OwnershipRow>();}
  private async requireCatalog(kind:ItemKind,itemId:string){const row=kind==="VARIANT"?await this.db.prepare(`SELECT 1 ok FROM pinoria_wearable_variants v JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE v.id=? AND v.status='ACTIVE' AND w.status='ACTIVE'`).bind(parseCanonicalId<"pinoria_wearable_variant">(itemId)).first():await this.db.prepare(`SELECT 1 ok FROM pinoria_relics WHERE id=? AND status='ACTIVE'`).bind(parseCanonicalId<"pinoria_relic">(itemId)).first();if(!row)catalogUnavailable();}
  private async isEquipped(selfId:SelfId,kind:ItemKind,itemId:string){return kind==="VARIANT"?Boolean(await this.db.prepare(`SELECT 1 present FROM pinoria_characters c JOIN pinoria_character_loadout_slots s ON s.character_id=c.id WHERE c.pinoria_self_id=? AND s.variant_id=? LIMIT 1`).bind(selfId,itemId).first()):Boolean(await this.db.prepare(`SELECT 1 present FROM pinoria_characters c JOIN pinoria_character_relic_loadout_slots s ON s.character_id=c.id WHERE c.pinoria_self_id=? AND s.relic_id=? LIMIT 1`).bind(selfId,itemId).first());}
  private async validateVariant(selfId:SelfId,id:VariantId|null,slot:PinoriaWardrobeSlot){if(!id)return;const row=await this.db.prepare(`SELECT w.slot,w.item_type,v.status variant_status,w.status wearable_status FROM pinoria_self_ward_variant_ownership o JOIN pinoria_wearable_variants v ON v.id=o.variant_id JOIN pinoria_wearable_items w ON w.id=v.wearable_id WHERE o.pinoria_self_id=? AND o.variant_id=? AND o.status='OWNED'`).bind(selfId,id).first<{slot:PinoriaWardrobeSlot|"WINGS"|null;item_type:string;variant_status:string;wearable_status:string}>();if(!row)unowned();if(row.item_type!=="WEARABLE"||!row.slot||canonicalWardrobeSlot(row.slot)!==slot)slotMismatch();if(row.variant_status!=="ACTIVE"||row.wearable_status!=="ACTIVE")catalogUnavailable();}
  private async validateRelic(selfId:SelfId,id:RelicId){const row=await this.db.prepare(`SELECT r.status FROM pinoria_self_relic_ownership o JOIN pinoria_relics r ON r.id=o.relic_id WHERE o.pinoria_self_id=? AND o.relic_id=? AND o.status='OWNED'`).bind(selfId,id).first<{status:string}>();if(!row)unowned();if(row.status!=="ACTIVE")catalogUnavailable();}
  private receipt(scope:string,input:ReplayEvidence,subjectId:CanonicalId,result:unknown,at:string){return this.db.prepare(`INSERT INTO command_receipts(id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at) VALUES(?,?,?,?,?,?,?)`).bind(createCanonicalId<"command_receipt">(),scope,input.idempotencyKeyHash,input.requestFingerprint,subjectId,JSON.stringify(result),at);}
  private async replay<T>(scope:string,input:ReplayEvidence):Promise<T|null>{const row=await this.db.prepare(`SELECT request_fingerprint,result_json FROM command_receipts WHERE command_scope=? AND idempotency_key_hash=?`).bind(scope,input.idempotencyKeyHash).first<{request_fingerprint:string;result_json:string}>();if(!row)return null;if(row.request_fingerprint!==input.requestFingerprint)idempotencyConflict();return JSON.parse(row.result_json) as T;}
}

function emptyCharacterSlots():CharacterSlots{return{"HEAD/HAIR":null,FACE:null,HEADWEAR:null,OUTFIT:null,BACK:null,AURA_BACK:null,AURA_GROUND:null,PATH_MARK:null};}
function emptyRelicSlots():RelicSlots{return{"1":null,"2":null,"3":null,"4":null,"5":null,"6":null,"7":null,"8":null};}
function copyCharacterSlots(slots:CharacterSlots){return{...slots};}
function copyRelicSlots(slots:RelicSlots){return{...slots};}
function validateCharacterSlots(value:CharacterSlots){const keys=Object.keys(value).sort(),expected=[...PINORIA_WARDROBE_SLOTS].sort();if(keys.length!==expected.length||keys.some((key,index)=>key!==expected[index]))invalid("Character setup must contain all eight canonical slots");}
function validateRelicSlots(value:RelicSlots){const keys=Object.keys(value).sort(),expected=[...PINORIA_RELIC_SLOTS].sort();if(keys.length!==expected.length||keys.some((key,index)=>key!==expected[index]))invalid("Relic setup must contain all eight canonical slots");}
function validateReplay(input:ReplayEvidence){if(!HASH.test(input.idempotencyKeyHash)||!HASH.test(input.requestFingerprint))invalid("Ward idempotency values must be lowercase SHA-256 hashes");}
function validateVersion(value:number){if(!Number.isSafeInteger(value)||value<0)invalid("Ward version must be a non-negative integer");}
function bounded(value:string,max:number,label:string){const result=value.trim();if(!result||result.length>max)invalid(`Ward ${label} is invalid`);return result;}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
function subjectUnavailable():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeLearnerUnavailable,message:"Active Pinoria Self is unavailable",category:"not_found",httpStatus:404});}
function characterRequired():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeCharacterRequired,message:"Run Pinoria onboarding before editing this Personal Ward setup",category:"conflict",httpStatus:409});}
function catalogUnavailable():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeCatalogUnavailable,message:"Personal Ward catalog item is unavailable",category:"conflict",httpStatus:409});}
function unowned():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeUnownedVariant,message:"Personal Ward item is not currently owned",category:"forbidden",httpStatus:403});}
function slotMismatch():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeSlotMismatch,message:"Item is incompatible with the selected Character slot",category:"conflict",httpStatus:409});}
function stale():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeStaleVersion,message:"Personal Ward setup changed before this command could commit",category:"conflict",httpStatus:409});}
function idempotencyConflict():never{throw new DomainError({code:ErrorCode.PinoriaWardrobeIdempotencyConflict,message:"Personal Ward idempotency key was reused with a different request",category:"conflict",httpStatus:409});}
function revocationConflict(message:string):never{throw new DomainError({code:ErrorCode.PinoriaWardrobeRevocationConflict,message,category:"conflict",httpStatus:409});}
function mapPersistence(error:unknown):never{const text=String(error);if(text.includes("STATE_CONFLICT")||text.includes("UNIQUE constraint failed: command_receipts")||text.includes("UNIQUE constraint failed: pinoria_wardrobe_state.student_profile_id"))stale();if(text.includes("ITEM_EQUIPPED"))revocationConflict("Unequip this item before revoking ownership");if(text.includes("CATALOG_UNAVAILABLE"))catalogUnavailable();if(text.includes("UNOWNED"))unowned();if(text.includes("SLOT_MISMATCH"))slotMismatch();if(text.includes("CHARACTER_MISMATCH"))characterRequired();if(text.includes("UNIQUE constraint failed: pinoria_character_relic_loadout_slots.character_id, pinoria_character_relic_loadout_slots.relic_id"))invalid("A Relic can occupy only one Relic slot");throw error;}
