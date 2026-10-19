import {createCanonicalId} from "../../../platform/ids/canonical-id";
/** PAP-665 internal outbox reader. The caller MUST first authenticate the
 * display runtime token with DisplayPlatformService.runtimeContext and pass
 * the resulting server-side session ID. Never expose operator data to TVs.
 */
export type TvReplayDelivery = {
  id:string; centerId:string; displayId:string; sessionId:string;
  presentationId:string; revision:number;
};
export class PinoriaTvReplayOutbox {
  constructor(private readonly db:D1Database){}
  /** Internal prepared CAS only. The operator endpoint MUST batch this with its
   * durable idempotency receipt and audit; never run this statement alone.
   * A stale/revoked session, anonymous device, inactive event or pending replay
   * produces zero rows; SQL uniqueness fences concurrent writers.
   */
  prepareDispatch(centerId:string,displayId:string,sessionId:string,presentationId:string,
    idempotencyKeyHash:string,requestFingerprint:string,now:string){
    if(!centerId||!displayId||!sessionId||!presentationId||
      !/^[0-9a-f]{64}$/.test(idempotencyKeyHash)||!/^[0-9a-f]{64}$/.test(requestFingerprint)||
      !Number.isFinite(Date.parse(now)))throw new TypeError("Invalid replay dispatch evidence");
    const commandId=createCanonicalId<"pinoria_tv_replay_command">();
    return {commandId,statement:this.db.prepare(`
      INSERT INTO pinoria_tv_replay_commands(
        id,center_id,display_id,session_id,device_id,presentation_id,command_revision,
        idempotency_key_hash,request_fingerprint,created_at)
      SELECT ?,p.center_id,s.display_id,s.id,s.device_id,p.id,
        (SELECT COALESCE(MAX(r.command_revision),0)+1 FROM pinoria_tv_replay_commands r WHERE r.display_id=s.display_id),
        ?,?,?
      FROM display_runtime_sessions s
      JOIN display_definitions d ON d.id=s.display_id
      JOIN display_devices device ON device.id=s.device_id
      JOIN pinoria_tv_presentation_events p ON p.center_id=d.scope_id AND p.id=?
      WHERE s.id=? AND s.display_id=? AND d.scope_id=?
        AND s.status='ACTIVE' AND s.expires_at>? AND s.last_seen_at>=?
        AND s.effective_scope_type='CENTER' AND s.effective_scope_id=?
        AND d.scope_type='CENTER' AND d.runtime_type='PINORIA_HOUSE' AND d.status='ACTIVE'
        AND device.status='ACTIVE' AND p.claimed_at IS NOT NULL AND p.completed_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM pinoria_tv_replay_commands pending
          WHERE pending.display_id=s.display_id AND pending.resolution='PENDING')
    `).bind(commandId,idempotencyKeyHash,requestFingerprint,now,presentationId,
      sessionId,displayId,centerId,now,new Date(Date.parse(now)-30_000).toISOString(),centerId)};
  }
  /** Prepared durable command receipt to batch AFTER prepareDispatch.statement.
   * The invalid JSON sentinel fails the entire batch if dispatch admitted zero rows.
   * The operator writer must also append an audit in the SAME D1 batch.
   */
  prepareDispatchReceipt(commandId:string,presentationId:string,idempotencyKeyHash:string,
    requestFingerprint:string,now:string){
    if(!commandId||!presentationId||!/^[0-9a-f]{64}$/.test(idempotencyKeyHash)||
      !/^[0-9a-f]{64}$/.test(requestFingerprint)||!Number.isFinite(Date.parse(now))){
      throw new TypeError("Invalid replay dispatch receipt evidence");
    }
    return this.db.prepare(`
      INSERT INTO command_receipts(
        id,command_scope,idempotency_key_hash,request_fingerprint,subject_id,result_json,completed_at)
      VALUES(?, 'pinoria.presentation.replay', ?, ?, ?,
        CASE WHEN EXISTS(SELECT 1 FROM pinoria_tv_replay_commands
          WHERE id=? AND presentation_id=? AND idempotency_key_hash=? AND request_fingerprint=?)
          THEN ? ELSE '!' END, ?)
    `).bind(createCanonicalId<"command_receipt">(),idempotencyKeyHash,requestFingerprint,
      commandId,commandId,presentationId,idempotencyKeyHash,requestFingerprint,
      JSON.stringify({commandId,presentationId}),now);
  }
  /** Idempotent ACK, fenced by the authenticated Core runtime session.
   * This updates only replay receipt metadata, never domain presentation state.
   */
  async acknowledgeForRuntime(centerId:string,displayId:string,sessionId:string,commandId:string,revision:number){
    if(!centerId||!displayId||!sessionId||!commandId||!Number.isSafeInteger(revision)||revision<=0)return false;
    const now=new Date().toISOString();
    const result=await this.db.prepare(`
      UPDATE pinoria_tv_replay_commands SET resolution='ACKED',resolved_at=?
      WHERE id=? AND center_id=? AND display_id=? AND session_id=? AND command_revision=?
        AND resolution='PENDING' AND EXISTS (
          SELECT 1 FROM display_runtime_sessions s
          JOIN display_definitions d ON d.id=s.display_id
          JOIN pinoria_tv_presentation_events p ON p.id=pinoria_tv_replay_commands.presentation_id
          WHERE s.id=pinoria_tv_replay_commands.session_id AND s.status='ACTIVE'
            AND s.expires_at>? AND s.display_id=pinoria_tv_replay_commands.display_id
            AND s.device_id=pinoria_tv_replay_commands.device_id
            AND s.effective_scope_type='CENTER' AND s.effective_scope_id=pinoria_tv_replay_commands.center_id
            AND d.status='ACTIVE' AND d.runtime_type='PINORIA_HOUSE'
            AND d.scope_type='CENTER' AND d.scope_id=pinoria_tv_replay_commands.center_id
            AND p.center_id=pinoria_tv_replay_commands.center_id
            AND p.claimed_at IS NOT NULL AND p.completed_at IS NULL
        )
    `).bind(now,commandId,centerId,displayId,sessionId,revision,now).run();
    return Number(result.meta.changes??0)===1;
  }
  async pendingForRuntime(centerId:string,displayId:string,sessionId:string):Promise<TvReplayDelivery|null>{
    if(!centerId||!displayId||!sessionId)return null;
    const row=await this.db.prepare(`
      SELECT r.id,r.center_id,r.display_id,r.session_id,r.presentation_id,r.command_revision
      FROM pinoria_tv_replay_commands r
      JOIN display_runtime_sessions s ON s.id=r.session_id
      JOIN display_definitions d ON d.id=r.display_id
      JOIN pinoria_tv_presentation_events p ON p.id=r.presentation_id
      WHERE r.center_id=? AND r.display_id=? AND r.session_id=?
        AND r.resolution='PENDING' AND s.status='ACTIVE'
        AND s.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')
        AND s.display_id=r.display_id AND s.device_id=r.device_id
        AND s.effective_scope_type='CENTER' AND s.effective_scope_id=r.center_id
        AND d.status='ACTIVE' AND d.runtime_type='PINORIA_HOUSE'
        AND d.scope_type='CENTER' AND d.scope_id=r.center_id
        AND p.center_id=r.center_id AND p.claimed_at IS NOT NULL AND p.completed_at IS NULL
      LIMIT 1
    `).bind(centerId,displayId,sessionId).first<{
      id:string;center_id:string;display_id:string;session_id:string;presentation_id:string;command_revision:number;
    }>();
    return row?{id:row.id,centerId:row.center_id,displayId:row.display_id,
      sessionId:row.session_id,presentationId:row.presentation_id,revision:row.command_revision}:null;
  }
}
