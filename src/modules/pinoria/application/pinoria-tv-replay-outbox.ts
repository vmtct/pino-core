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
