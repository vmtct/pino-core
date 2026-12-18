import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { createCanonicalId, parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { PinoriaPresenceActor, PinoriaPresenceActorType, PinoriaPresenceExperience, PinoriaPresenceSnapshot, PinoriaPresenceSourceType } from "../domain/pinoria-presence";
import type { PinoriaSelfId } from "../domain/pinoria-self";


interface SourceRow {
  cursor: number;
  pinoria_self_id: string | null;
  actor_type: PinoriaPresenceActorType | null;
  source_type: PinoriaPresenceSourceType | null;
  source_id: string | null;
  opened_at: string | null;
  display_name: string | null;
  character_id: string | null;
  config_json: string | null;
  loadout_version: number | null;
  loadout_slots_json: string | null;
  ward_render_variants_json: string | null;
  ward_active_sets_json: string | null;
  experience_json: string | null;
}
interface StreamRow {
  sequence: number;
  stream_kind: "PRESENCE_EVENT" | "RECONCILE_REQUIRED";
  id: string | null;
  event_type: "ARRIVAL" | "DEPARTURE" | null;
  actor_type: PinoriaPresenceActorType | null;
  source_type: PinoriaPresenceSourceType;
  source_id: string;
  pinoria_self_id: string;
  occurred_at: string;
  payload_json: string | null;
}

export interface LearnerPresenceTransition {
  eventId: CanonicalId<"pinoria_house_event">;
  eventType: "ARRIVAL" | "DEPARTURE";
  centerId: CanonicalId<"center">;
  visitId: CanonicalId<"student_visit">;
  pinoriaSelfId: PinoriaSelfId;
  occurredAt: string;
  createdAt: string;
}

export interface StaffPresenceTransition {
  eventType: "ARRIVAL" | "DEPARTURE";
  centerId: CanonicalId<"center">;
  sessionId: CanonicalId<"timekeeping_session">;
  staffMemberId: CanonicalId<"staff_member">;
  pinoriaSelfId: PinoriaSelfId;
  occurredAt: string;
  createdAt: string;
  closeMutationId?: CanonicalId<"workforce_mutation">;
}

export class PinoriaPresenceService {
  constructor(private readonly db: D1Database) {}

  learnerTransitionStatements(input: LearnerPresenceTransition): D1PreparedStatement[] {
    const eventId = input.eventId;
    const sourceGuard = input.eventType === "ARRIVAL"
      ? `EXISTS(SELECT 1 FROM student_visits current_source WHERE current_source.id=? AND current_source.center_id=? AND current_source.checked_out_at IS NULL)`
      : `EXISTS(SELECT 1 FROM student_visits current_source WHERE current_source.id=? AND current_source.center_id=? AND current_source.checked_out_at=?)`;
    const sourceArgs = input.eventType === "ARRIVAL"
      ? [input.visitId, input.centerId]
      : [input.visitId, input.centerId, input.occurredAt];
    return this.transitionStatements({
      eventId,
      eventType: input.eventType,
      actorType: "LEARNER",
      sourceType: "STUDENT_VISIT",
      sourceId: input.visitId,
      centerId: input.centerId,
      pinoriaSelfId: input.pinoriaSelfId,
      occurredAt: input.occurredAt,
      createdAt: input.createdAt,
      sourceGuard,
      sourceArgs,
      payloadSql: `COALESCE(
        (SELECT payload_json FROM pinoria_house_events WHERE id=?),
        (SELECT json_object(
          'displayName',s.display_name,
          'characterId',c.id,
          'character',json(COALESCE(c.config_json,'null')),
          'loadout',CASE WHEN c.id IS NULL THEN NULL ELSE json_object(
            'version',COALESCE(lo.version,0),
            'slots',json(COALESCE((SELECT json_group_object(ls.slot,ls.variant_id) FROM pinoria_character_loadout_slots ls WHERE ls.character_id=c.id),'{}'))
          ) END
        ) FROM student_visits v
          JOIN student_profile_identity_view s ON s.id=v.student_profile_id
          JOIN person_student_profile_links pl ON pl.student_profile_id=s.id
          JOIN pinoria_selfs ps ON ps.person_id=pl.person_id AND ps.id=?
          LEFT JOIN pinoria_characters c ON c.pinoria_self_id=ps.id
          LEFT JOIN pinoria_character_loadouts lo ON lo.character_id=c.id
          WHERE v.id=?)
      )`,
      payloadArgs: [input.eventId, input.pinoriaSelfId, input.visitId],
    });
  }

  staffTransitionStatements(input: StaffPresenceTransition): D1PreparedStatement[] {
    const eventId = createCanonicalId<"pinoria_presence_event">();
    const sourceGuard = input.eventType === "ARRIVAL"
      ? `EXISTS(SELECT 1 FROM workforce_timekeeping_sessions current_source WHERE current_source.id=? AND current_source.staff_member_id=? AND current_source.center_id=? AND current_source.status='OPEN')`
      : `EXISTS(SELECT 1 FROM workforce_timekeeping_sessions current_source WHERE current_source.id=? AND current_source.staff_member_id=? AND current_source.center_id=? AND current_source.status='CLOSED' AND current_source.close_mutation_id=?)`;
    const sourceArgs = input.eventType === "ARRIVAL"
      ? [input.sessionId, input.staffMemberId, input.centerId]
      : [input.sessionId, input.staffMemberId, input.centerId, requiredMutation(input.closeMutationId)];
    const payloadSql = `(SELECT json_object(
      'displayName',w.display_label,
      'characterId',c.id,
      'character',json(COALESCE(c.config_json,'null')),
      'loadout',CASE WHEN c.id IS NULL THEN NULL ELSE json_object(
        'version',COALESCE(l.version,0),
        'slots',json(COALESCE((SELECT json_group_object(ls.slot,ls.variant_id) FROM pinoria_character_loadout_slots ls WHERE ls.character_id=c.id),'{}'))
      ) END
    ) FROM workforce_staff_members w
      JOIN person_staff_member_links pl ON pl.staff_member_id=w.id
      JOIN pinoria_selfs ps ON ps.person_id=pl.person_id AND ps.id=?
      LEFT JOIN pinoria_characters c ON c.pinoria_self_id=ps.id
      LEFT JOIN pinoria_character_loadouts l ON l.character_id=c.id
      WHERE w.id=?)`;
    return this.transitionStatements({
      eventId,
      eventType: input.eventType,
      actorType: "STAFF",
      sourceType: "TIMEKEEPING_SESSION",
      sourceId: input.sessionId,
      centerId: input.centerId,
      pinoriaSelfId: input.pinoriaSelfId,
      occurredAt: input.occurredAt,
      createdAt: input.createdAt,
      sourceGuard,
      sourceArgs,
      payloadSql,
      payloadArgs: [input.pinoriaSelfId, input.staffMemberId],
    });
  }

  async snapshot(centerId: CanonicalId<"center">,environment?:string): Promise<PinoriaPresenceSnapshot> {
    // A legacy database cannot prepare SQL referencing the optional Person tables.
    // Skip the whole legacy result when installed. Never combine rows from two reads.
    const legacy = "COALESCE((SELECT b.balance FROM pinoria_pls_balances b WHERE b.student_profile_id=v.student_profile_id),0)";
    const person = `(SELECT b.balance FROM candidate_person_pls_balances b WHERE b.person_id=pl.person_id AND s.person_id=pl.person_id AND s.status='ACTIVE'
      AND (SELECT COUNT(*) FROM (SELECT student_profile_id,person_id FROM person_student_profile_links UNION ALL SELECT student_profile_id,person_id FROM person_student_profile_explicit_links) x WHERE x.student_profile_id=v.student_profile_id)=1)`;
    const readSnapshot = async (installed: boolean) => {
      const modeSql = installed
        ? "(SELECT mode FROM candidate_person_pls_cutover_control WHERE id=1 AND typeof(epoch)='integer' AND epoch BETWEEN 1 AND 9007199254740991)"
        : "'ABSENT'";
      const plsSql = installed
        ? `CASE ${modeSql} WHEN 'LEGACY' THEN ${legacy} WHEN 'PERSON' THEN ${person} END`
        : legacy;
      return (await this.db.prepare(`
      WITH projection_cursor AS (
        SELECT COALESCE(MAX(sequence),0) cursor, ${modeSql} AS ledger_mode
        FROM pinoria_presence_projection_stream
        WHERE center_id=?
        ${installed ? "" : "HAVING NOT EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name='candidate_person_pls_cutover_control')"}
      ), ward_set_catalog AS (
        SELECT COALESCE(json_group_array(json_object(
          'id',ws.id,'webmAssetKey',ws.webm_asset_key,
          'members',json(COALESCE((SELECT json_group_array(wm.variant_id) FROM pinoria_ward_set_members wm WHERE wm.set_id=ws.id),'[]'))
        )),'[]') payload
        FROM pinoria_ward_sets ws
        WHERE ws.status='ACTIVE' AND ws.webm_asset_key IS NOT NULL
          AND EXISTS(SELECT 1 FROM pinoria_ward_set_members wm WHERE wm.set_id=ws.id)
      ), learner_path_context AS (
        SELECT v.id visit_id,
          COALESCE(
            (SELECT json_object('id',p.id,'code',p.code,'displayName',p.display_name)
             FROM registrations r
             JOIN sessions x ON x.id=r.session_id
             JOIN path_programs p ON p.id=x.path_program_id
             WHERE r.id=v.source_registration_id AND r.resolved_student_profile_id=v.student_profile_id AND x.center_id=v.center_id
             LIMIT 1),
            CASE WHEN (SELECT count(DISTINCT s.path_program_id) FROM subscriptions s WHERE s.student_profile_id=v.student_profile_id AND s.lifecycle='ACTIVE')=1
              THEN (SELECT json_object('id',p.id,'code',p.code,'displayName',p.display_name)
                    FROM subscriptions s JOIN path_programs p ON p.id=s.path_program_id
                    WHERE s.student_profile_id=v.student_profile_id AND s.lifecycle='ACTIVE'
                    ORDER BY s.activated_at DESC,s.id LIMIT 1)
              ELSE NULL END
          ) path_json
        FROM student_visits v WHERE v.checked_out_at IS NULL
      ), learner_class_context AS (
        SELECT v.id visit_id,
          COALESCE(
            (SELECT json_object(
              'runningClass',json_object('id',rc.id,'operationalName',rc.operational_name),
              'learningSpace',json_object('id',ls.id,'code',ls.code,'displayName',ls.display_name)
            )
             FROM registrations r
             JOIN sessions x ON x.id=r.session_id
             JOIN running_classes rc ON rc.id=x.running_class_id
             JOIN learning_spaces ls ON ls.id=rc.learning_space_id
             WHERE r.id=v.source_registration_id AND r.resolved_student_profile_id=v.student_profile_id AND x.center_id=v.center_id
             LIMIT 1),
            CASE WHEN (
              SELECT count(DISTINCT e.running_class_id)
              FROM subscriptions s
              JOIN enrollments e ON e.subscription_id=s.id
              JOIN running_classes rc ON rc.id=e.running_class_id
              JOIN learning_spaces ls ON ls.id=rc.learning_space_id
              WHERE s.student_profile_id=v.student_profile_id AND s.lifecycle='ACTIVE'
                AND e.ended_at IS NULL
                AND e.effective_from_local_date<=date(v.checked_in_at)
                AND (e.effective_until_exclusive_local_date IS NULL OR date(v.checked_in_at)<e.effective_until_exclusive_local_date)
                AND rc.center_id=v.center_id AND rc.status='ACTIVE' AND ls.status='ACTIVE'
            )=1 THEN (
              SELECT json_object(
                'runningClass',json_object('id',rc.id,'operationalName',rc.operational_name),
                'learningSpace',json_object('id',ls.id,'code',ls.code,'displayName',ls.display_name)
              )
              FROM subscriptions s
              JOIN enrollments e ON e.subscription_id=s.id
              JOIN running_classes rc ON rc.id=e.running_class_id
              JOIN learning_spaces ls ON ls.id=rc.learning_space_id
              WHERE s.student_profile_id=v.student_profile_id AND s.lifecycle='ACTIVE'
                AND e.ended_at IS NULL
                AND e.effective_from_local_date<=date(v.checked_in_at)
                AND (e.effective_until_exclusive_local_date IS NULL OR date(v.checked_in_at)<e.effective_until_exclusive_local_date)
                AND rc.center_id=v.center_id AND rc.status='ACTIVE' AND ls.status='ACTIVE'
              ORDER BY e.effective_from_local_date DESC,e.id LIMIT 1
            ) ELSE NULL END
          ) context_json
        FROM student_visits v WHERE v.checked_out_at IS NULL
      ), learner_companion_context AS (
        SELECT v.id visit_id,
          CASE WHEN (
            SELECT count(*) FROM pinoria_companions c
            JOIN pinoria_companion_species s ON s.id=c.species_id AND s.status='ACTIVE'
            JOIN pinoria_companion_progression p ON p.companion_id=c.id
            WHERE c.student_profile_id=v.student_profile_id AND c.status='ACTIVE'
          )=1 THEN (
            SELECT json_object(
              'id',c.id,
              'species',json_object(
                'id',s.id,'key',s.species_key,'displayName',s.display_name,
                'assetKey',s.companion_asset_key,'presentationProfileKey',s.presentation_profile_key
              ),
              'materializationLevel',p.materialization_level,'state',p.state,'stageFeedCount',p.stage_feed_count
            )
            FROM pinoria_companions c
            JOIN pinoria_companion_species s ON s.id=c.species_id AND s.status='ACTIVE'
            JOIN pinoria_companion_progression p ON p.companion_id=c.id
            WHERE c.student_profile_id=v.student_profile_id AND c.status='ACTIVE'
            ORDER BY c.acquired_at,c.id LIMIT 1
          ) ELSE NULL END companion_json
        FROM student_visits v WHERE v.checked_out_at IS NULL
      ), active_sources AS (
        SELECT ps.id pinoria_self_id,'LEARNER' actor_type,'STUDENT_VISIT' source_type,v.id source_id,v.checked_in_at opened_at,
          s.display_name,c.id character_id,c.config_json,l.version loadout_version,
          COALESCE((SELECT json_group_object(ls.slot,ls.variant_id) FROM pinoria_character_loadout_slots ls WHERE ls.character_id=c.id),'{}') loadout_slots_json,
          COALESCE((SELECT json_group_array(json_object(
            'slot',CASE WHEN wi.slot='WINGS' THEN 'BACK' ELSE wi.slot END,
            'variantId',wv.id,'renderMode',wv.render_mode,'assetKey',wv.asset_key,'posterAssetKey',wv.poster_asset_key,
            'renderMetadata',json(wv.render_metadata_json)
          )) FROM pinoria_character_loadout_slots rls
          JOIN pinoria_wearable_variants wv ON wv.id=rls.variant_id AND wv.status='ACTIVE'
          JOIN pinoria_wearable_items wi ON wi.id=wv.wearable_id AND wi.status='ACTIVE'
          WHERE rls.character_id=c.id),'[]') ward_render_variants_json,
          (SELECT payload FROM ward_set_catalog) ward_active_sets_json,
          json_object(
            'schemaVersion',1,
            'studentProfileId',v.student_profile_id,
            'path',CASE WHEN lp.path_json IS NULL THEN NULL ELSE json(lp.path_json) END,
            'runningClass',CASE WHEN lc.context_json IS NULL THEN NULL ELSE json_extract(lc.context_json,'$.runningClass') END,
            'learningSpace',CASE WHEN lc.context_json IS NULL THEN NULL ELSE json_extract(lc.context_json,'$.learningSpace') END,
            'companion',CASE WHEN lco.companion_json IS NULL THEN NULL ELSE json(lco.companion_json) END,
            'resources',json_object(
              'plsBalance',${plsSql},
              'fruitBalance',COALESCE((SELECT rw.balance FROM pinoria_resource_wallets rw WHERE rw.student_profile_id=v.student_profile_id AND rw.resource_type='FRUIT'),0)
            )
          ) experience_json
        FROM student_visits v
        JOIN person_student_profile_links pl ON pl.student_profile_id=v.student_profile_id
        JOIN pinoria_selfs ps ON ps.person_id=pl.person_id AND ps.status='ACTIVE'
        JOIN student_profile_identity_view s ON s.id=v.student_profile_id
        LEFT JOIN pinoria_characters c ON c.pinoria_self_id=ps.id
        LEFT JOIN pinoria_character_loadouts l ON l.character_id=c.id
        LEFT JOIN learner_path_context lp ON lp.visit_id=v.id
        LEFT JOIN learner_class_context lc ON lc.visit_id=v.id
        LEFT JOIN learner_companion_context lco ON lco.visit_id=v.id
        WHERE v.center_id=? AND v.checked_out_at IS NULL
        UNION ALL
        SELECT ps.id pinoria_self_id,'STAFF' actor_type,'TIMEKEEPING_SESSION' source_type,t.id source_id,t.check_in_at opened_at,
          w.display_label,c.id character_id,c.config_json,l.version loadout_version,
          COALESCE((SELECT json_group_object(ls.slot,ls.variant_id) FROM pinoria_character_loadout_slots ls WHERE ls.character_id=c.id),'{}') loadout_slots_json,
          COALESCE((SELECT json_group_array(json_object(
            'slot',CASE WHEN wi.slot='WINGS' THEN 'BACK' ELSE wi.slot END,
            'variantId',wv.id,'renderMode',wv.render_mode,'assetKey',wv.asset_key,'posterAssetKey',wv.poster_asset_key,
            'renderMetadata',json(wv.render_metadata_json)
          )) FROM pinoria_character_loadout_slots rls
          JOIN pinoria_wearable_variants wv ON wv.id=rls.variant_id AND wv.status='ACTIVE'
          JOIN pinoria_wearable_items wi ON wi.id=wv.wearable_id AND wi.status='ACTIVE'
          WHERE rls.character_id=c.id),'[]') ward_render_variants_json,
          (SELECT payload FROM ward_set_catalog) ward_active_sets_json,
          NULL experience_json
        FROM workforce_timekeeping_sessions t
        JOIN person_staff_member_links pl ON pl.staff_member_id=t.staff_member_id
        JOIN pinoria_selfs ps ON ps.person_id=pl.person_id AND ps.status='ACTIVE'
        JOIN workforce_staff_members w ON w.id=t.staff_member_id
        LEFT JOIN pinoria_characters c ON c.pinoria_self_id=ps.id
        LEFT JOIN pinoria_character_loadouts l ON l.character_id=c.id
        WHERE t.center_id=? AND t.status='OPEN'
      )
      SELECT projection_cursor.cursor,projection_cursor.ledger_mode,active_sources.*
      FROM projection_cursor
      LEFT JOIN active_sources ON 1=1
      ORDER BY active_sources.opened_at,active_sources.source_id
      `).bind(centerId, centerId, centerId).all<SourceRow & {ledger_mode: string | null}>()).results;
    };
    const legacyRows = await readSnapshot(false);
    const rows = legacyRows.length ? legacyRows : await readSnapshot(true);
    const mode = rows[0]?.ledger_mode;
    if (mode === "DRAIN") throw Error("PLS_CUTOVER_DRAIN");
    if (mode !== "ABSENT" && mode !== "LEGACY" && mode !== "PERSON") throw Error("PLS_CUTOVER_CONTROL_UNAVAILABLE");
    if (mode === "PERSON" && environment !== "development" && environment !== "staging") throw Error("PLS_PERSON_READ_ENVIRONMENT_DENIED");
    const cursor = Number(rows[0]?.cursor ?? 0);
    const actors = new Map<string, PinoriaPresenceActor>();
    for (const row of rows) {
      if (row.pinoria_self_id === null) continue;
      if (!row.actor_type || !row.source_type || !row.source_id || !row.opened_at || row.display_name === null || row.loadout_slots_json === null || row.ward_render_variants_json === null || row.ward_active_sets_json === null) invalid("Presence snapshot source is incomplete");
      const pinoriaSelfId = parseCanonicalId<"pinoria_self">(row.pinoria_self_id);
      const source = { actorType: row.actor_type, sourceType: row.source_type, sourceId: parseCanonicalId(row.source_id), openedAt: row.opened_at };
      const experience = row.experience_json ? parseExperience(row.experience_json,mode==="PERSON") : null;
      const existing = actors.get(row.pinoria_self_id);
      if (!existing) {
        actors.set(row.pinoria_self_id, {
          pinoriaSelfId,
          actorType: row.actor_type,
          displayName: row.display_name,
          characterId: row.character_id ? parseCanonicalId<"pinoria_character">(row.character_id) : null,
          character: row.config_json ? parseJson(row.config_json) : null,
          loadout: row.character_id ? { version: row.loadout_version ?? 0, slots: parseLoadoutSlots(row.loadout_slots_json) } : null,
          wardRender: row.character_id ? parseWardRender(row.ward_render_variants_json, row.ward_active_sets_json ?? "[]") : null,
          experience,
          sources: [source],
        });
        continue;
      }
      existing.sources.push(source);
      if (row.actor_type === "STAFF") {
        existing.actorType = "STAFF";
        existing.displayName = row.display_name;
      }
      if (experience) {
        if (existing.experience && existing.experience.studentProfileId !== experience.studentProfileId) invalid("Presence learner context conflicts across sources");
        existing.experience = experience;
      }
      if (!existing.characterId && row.character_id) {
        existing.characterId = parseCanonicalId<"pinoria_character">(row.character_id);
        existing.character = row.config_json ? parseJson(row.config_json) : null;
        existing.loadout = { version: row.loadout_version ?? 0, slots: parseLoadoutSlots(row.loadout_slots_json) };
        existing.wardRender = parseWardRender(row.ward_render_variants_json, row.ward_active_sets_json ?? "[]");
      }
    }
    return { centerId, cursor, actors: [...actors.values()] };
  }
  async events(centerId: CanonicalId<"center">, after: number, limit = 100) {
    if (!Number.isSafeInteger(after) || after < 0) invalid("Presence cursor is invalid");
    const bounded = Math.min(Math.max(limit, 1), 200);
    const rows = (await this.db.prepare(`SELECT p.sequence,p.stream_kind,e.id,e.event_type,e.actor_type,p.source_type,p.source_id,p.pinoria_self_id,p.occurred_at,e.payload_json
      FROM pinoria_presence_projection_stream p
      LEFT JOIN pinoria_presence_events e ON e.id=p.presence_event_id
      WHERE p.center_id=? AND p.sequence>? ORDER BY p.sequence LIMIT ?`).bind(centerId, after, bounded).all<StreamRow>()).results;
    return {
      centerId,
      after,
      cursor: rows.at(-1)?.sequence ?? after,
      events: rows.map((row) => row.stream_kind === "RECONCILE_REQUIRED"
        ? { sequence: row.sequence, kind: "RECONCILE_REQUIRED" as const, pinoriaSelfId: parseCanonicalId<"pinoria_self">(row.pinoria_self_id), sourceType: row.source_type, sourceId: parseCanonicalId(row.source_id), occurredAt: row.occurred_at }
        : presenceEvent(row)),
    };
  }

  private transitionStatements(input: {
    eventId: CanonicalId;
    eventType: "ARRIVAL" | "DEPARTURE";
    actorType: PinoriaPresenceActorType;
    sourceType: PinoriaPresenceSourceType;
    sourceId: CanonicalId;
    centerId: CanonicalId<"center">;
    pinoriaSelfId: PinoriaSelfId;
    occurredAt: string;
    createdAt: string;
    sourceGuard: string;
    sourceArgs: unknown[];
    payloadSql: string;
    payloadArgs: unknown[];
  }): D1PreparedStatement[] {
    const otherSourceSql = `(
      EXISTS(SELECT 1 FROM student_visits v
        JOIN person_student_profile_links spl ON spl.student_profile_id=v.student_profile_id
        JOIN pinoria_selfs sps ON sps.person_id=spl.person_id
        WHERE sps.id=? AND v.center_id=? AND v.checked_out_at IS NULL
          AND NOT (?='STUDENT_VISIT' AND v.id=?))
      OR EXISTS(SELECT 1 FROM workforce_timekeeping_sessions t
        JOIN person_staff_member_links wpl ON wpl.staff_member_id=t.staff_member_id
        JOIN pinoria_selfs wps ON wps.person_id=wpl.person_id
        WHERE wps.id=? AND t.center_id=? AND t.status='OPEN'
          AND NOT (?='TIMEKEEPING_SESSION' AND t.id=?))
    )`;
    const otherArgs = [input.pinoriaSelfId, input.centerId, input.sourceType, input.sourceId, input.pinoriaSelfId, input.centerId, input.sourceType, input.sourceId];
    const event = this.db.prepare(`INSERT INTO pinoria_presence_events(id,center_id,event_type,actor_type,source_type,source_id,pinoria_self_id,occurred_at,payload_json,created_at)
      SELECT ?,?,?,?,?,?,?,?,${input.payloadSql},?
      WHERE ${input.sourceGuard} AND NOT ${otherSourceSql}`).bind(
      input.eventId, input.centerId, input.eventType, input.actorType, input.sourceType, input.sourceId, input.pinoriaSelfId, input.occurredAt,
      ...input.payloadArgs, input.createdAt, ...input.sourceArgs, ...otherArgs,
    );
    const visible = this.db.prepare(`INSERT INTO pinoria_presence_projection_stream(center_id,stream_kind,presence_event_id,pinoria_self_id,source_type,source_id,occurred_at,created_at)
      SELECT center_id,'PRESENCE_EVENT',id,pinoria_self_id,source_type,source_id,occurred_at,created_at FROM pinoria_presence_events WHERE id=?`).bind(input.eventId);
    const reconcile = this.db.prepare(`INSERT INTO pinoria_presence_projection_stream(center_id,stream_kind,presence_event_id,pinoria_self_id,source_type,source_id,occurred_at,created_at)
      SELECT ?,'RECONCILE_REQUIRED',NULL,?,?,?,?,?
      WHERE ${input.sourceGuard} AND ${otherSourceSql} AND NOT EXISTS(SELECT 1 FROM pinoria_presence_events WHERE id=?)`).bind(
      input.centerId, input.pinoriaSelfId, input.sourceType, input.sourceId, input.occurredAt, input.createdAt,
      ...input.sourceArgs, ...otherArgs, input.eventId,
    );
    return [event, visible, reconcile];
  }
}

function presenceEvent(row: StreamRow) {
  if (!row.id || !row.event_type || !row.actor_type || !row.payload_json) invalid("Presence projection is incomplete");
  return {
    sequence: row.sequence,
    kind: "PRESENCE_EVENT" as const,
    id: parseCanonicalId<"pinoria_presence_event">(row.id),
    type: row.event_type,
    actorType: row.actor_type,
    sourceType: row.source_type,
    sourceId: parseCanonicalId(row.source_id),
    pinoriaSelfId: parseCanonicalId<"pinoria_self">(row.pinoria_self_id),
    occurredAt: row.occurred_at,
    payload: parseJson(row.payload_json),
  };
}
function requiredMutation(value: CanonicalId<"workforce_mutation"> | undefined): CanonicalId<"workforce_mutation"> { if (!value) invalid("Close mutation is required for Staff departure"); return value; }
function parseJson(value: string): unknown { return JSON.parse(value) as unknown; }
function parseExperience(value: string,signedPls:boolean): PinoriaPresenceExperience {
  const raw = parseJson(value);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) invalid("Presence learner experience projection is invalid");
  const row = raw as Record<string, unknown>;
  if (row.schemaVersion !== 1 || typeof row.studentProfileId !== "string") invalid("Presence learner experience projection is invalid");
  const resources = requiredObject(row.resources, "Presence learner resource projection is invalid");
  const plsBalance = resourceBalance(resources.plsBalance,signedPls);
  const fruitBalance = resourceBalance(resources.fruitBalance);
  return {
    schemaVersion: 1,
    studentProfileId: parseCanonicalId<"student_profile">(row.studentProfileId),
    path: parsePathContext(row.path),
    runningClass: parseRunningClassContext(row.runningClass),
    learningSpace: parseLearningSpaceContext(row.learningSpace),
    companion: parseCompanionContext(row.companion),
    resources: { plsBalance, fruitBalance },
  };
}
function parsePathContext(value: unknown): PinoriaPresenceExperience["path"] {
  if (value === null) return null;
  const row = requiredObject(value, "Presence learner Path projection is invalid");
  if (typeof row.id !== "string" || typeof row.code !== "string" || typeof row.displayName !== "string" || !row.code.trim() || !row.displayName.trim()) invalid("Presence learner Path projection is invalid");
  return { id: parseCanonicalId<"path_program">(row.id), code: row.code, displayName: row.displayName };
}
function parseRunningClassContext(value: unknown): PinoriaPresenceExperience["runningClass"] {
  if (value === null) return null;
  const row = requiredObject(value, "Presence learner Running Class projection is invalid");
  if (typeof row.id !== "string" || typeof row.operationalName !== "string" || !row.operationalName.trim()) invalid("Presence learner Running Class projection is invalid");
  return { id: parseCanonicalId<"running_class">(row.id), operationalName: row.operationalName };
}
function parseLearningSpaceContext(value: unknown): PinoriaPresenceExperience["learningSpace"] {
  if (value === null) return null;
  const row = requiredObject(value, "Presence learner Learning Space projection is invalid");
  if (typeof row.id !== "string" || typeof row.code !== "string" || typeof row.displayName !== "string" || !row.code.trim() || !row.displayName.trim()) invalid("Presence learner Learning Space projection is invalid");
  return { id: parseCanonicalId<"learning_space">(row.id), code: row.code, displayName: row.displayName };
}
function parseCompanionContext(value: unknown): PinoriaPresenceExperience["companion"] {
  if (value === null) return null;
  const row = requiredObject(value, "Presence learner Companion projection is invalid");
  const species = requiredObject(row.species, "Presence learner Companion projection is invalid");
  if (
    typeof row.id !== "string" || typeof species.id !== "string" || typeof species.key !== "string" || typeof species.displayName !== "string" ||
    typeof species.assetKey !== "string" || typeof species.presentationProfileKey !== "string" || !species.key.trim() || !species.displayName.trim() || !species.assetKey.trim() || !species.presentationProfileKey.trim() ||
    !Number.isSafeInteger(row.materializationLevel) || Number(row.materializationLevel) < 1 ||
    (row.state !== "GROWING" && row.state !== "READY_FOR_RITUAL") || !Number.isSafeInteger(row.stageFeedCount) || Number(row.stageFeedCount) < 0
  ) invalid("Presence learner Companion projection is invalid");
  return {
    id: parseCanonicalId<"pinoria_companion">(row.id),
    species: {
      id: parseCanonicalId<"pinoria_companion_species">(species.id),
      key: species.key,
      displayName: species.displayName,
      assetKey: species.assetKey,
      presentationProfileKey: species.presentationProfileKey,
    },
    materializationLevel: Number(row.materializationLevel),
    state: row.state,
    stageFeedCount: Number(row.stageFeedCount),
  };
}
function requiredObject(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid(message);
  return value as Record<string, unknown>;
}
function resourceBalance(value: unknown,signed=false): number {
  if (!Number.isSafeInteger(value) || (!signed&&Number(value) < 0)) invalid("Presence learner resource projection is invalid");
  return Number(value);
}function parseLoadoutSlots(value: string): Record<string, CanonicalId<"pinoria_wearable_variant">> {
  const parsed = parseJson(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) invalid("Presence loadout projection is invalid");
  const result: Record<string, CanonicalId<"pinoria_wearable_variant">> = {};
  for (const [slot, variantId] of Object.entries(parsed)) {
    if (typeof variantId !== "string") invalid("Presence loadout projection is invalid");
    result[slot] = parseCanonicalId<"pinoria_wearable_variant">(variantId);
  }
  return result;
}
const WARD_RENDER_SLOTS = new Set(["HEAD/HAIR","FACE","HEADWEAR","OUTFIT","BACK","AURA_BACK","AURA_GROUND","PATH_MARK"]);
function parseWardRender(variantsValue: string, setsValue: string) {
  const parsed = parseJson(variantsValue);
  if (!Array.isArray(parsed)) invalid("Presence Ward render projection is invalid");
  const variants = parsed.map((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) invalid("Presence Ward render projection is invalid");
    const row = entry as Record<string, unknown>;
    if (typeof row.slot !== "string" || !WARD_RENDER_SLOTS.has(row.slot)) invalid("Presence Ward render slot is invalid");
    const renderMode = parseWardRenderMode(row.renderMode);
    if (row.assetKey !== null && typeof row.assetKey !== "string") invalid("Presence Ward render asset is invalid");
    if (row.posterAssetKey !== null && typeof row.posterAssetKey !== "string") invalid("Presence Ward render poster is invalid");
    if (typeof row.variantId !== "string") invalid("Presence Ward render variant is invalid");
    return {
      slot: row.slot as "HEAD/HAIR" | "FACE" | "HEADWEAR" | "OUTFIT" | "BACK" | "AURA_BACK" | "AURA_GROUND" | "PATH_MARK",
      variantId: parseCanonicalId<"pinoria_wearable_variant">(row.variantId),
      renderMode,
      assetKey: row.assetKey,
      posterAssetKey: row.posterAssetKey,
      renderMetadata: row.renderMetadata,
    };
  });
  const equipped = new Set(variants.map((variant) => variant.variantId));
  const parsedSets = parseJson(setsValue);
  if (!Array.isArray(parsedSets)) invalid("Presence Ward set projection is invalid");
  let webmAssetKey: string | null = null;
  for (const entry of parsedSets) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) invalid("Presence Ward set projection is invalid");
    const row = entry as Record<string, unknown>;
    if (typeof row.webmAssetKey !== "string" || !row.webmAssetKey.trim()) invalid("Presence Ward set projection is invalid");
    if (!Array.isArray(row.members) || row.members.length === 0) invalid("Presence Ward set projection is invalid");
    const members = row.members.map((member) => {
      if (typeof member !== "string") invalid("Presence Ward set projection is invalid");
      return parseCanonicalId<"pinoria_wearable_variant">(member);
    });
    if (members.every((member) => equipped.has(member))) {
      webmAssetKey = row.webmAssetKey;
      break;
    }
  }
  return { mode: webmAssetKey ? "SET_WEBM" as const : "LAYERED" as const, webmAssetKey, variants };
}
function parseWardRenderMode(value: unknown): "LAYER" | "STANDALONE" | "WEBM" {
  if (value === "LAYER" || value === "STANDALONE" || value === "WEBM") return value;
  return invalid("Presence Ward render mode is invalid");
}
function invalid(message: string): never { throw new DomainError({ code: ErrorCode.Conflict, message, category: "conflict", httpStatus: 409 }); }
