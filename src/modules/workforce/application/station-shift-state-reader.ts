/** PAP-3177: read side for append-only station transition persistence. No write
 * method or HTTP route before atomic source/authorization admission.
 */
import {validateStationChecklist,type StationChecklistConfig,type StationChecklistItem,type StationShiftScope,type StationShiftState} from "../domain/station-shift";
type ConfigRow={shift_template_id:string;version:number;items_json:string};
type TransitionRow={version:1|2;phase:"OPEN"|"CLOSE";config_version:number;occurred_at:string};
function parseConfig(row:ConfigRow):StationChecklistConfig{
  const items:unknown=JSON.parse(row.items_json);
  // DB revision guard checks exact shape; keep defense in depth on read.
  if(!Array.isArray(items))throw Error("STATION_CONFIG_INVALID");
  const config={id:row.shift_template_id,shiftTemplateId:row.shift_template_id,version:row.version,items:items as StationChecklistItem[]};
  validateStationChecklist(config,row.shift_template_id);return config;
}
export class StationShiftStateReader{
  constructor(private readonly db:D1Database){}
  async config(shiftTemplateId:string,version?:number):Promise<StationChecklistConfig|null>{
    const row=version===undefined
      ? await this.db.prepare("SELECT shift_template_id,version,items_json FROM workforce_station_shift_checklist_revisions WHERE shift_template_id=? ORDER BY version DESC LIMIT 1").bind(shiftTemplateId).first<ConfigRow>()
      : await this.db.prepare("SELECT shift_template_id,version,items_json FROM workforce_station_shift_checklist_revisions WHERE shift_template_id=? AND version=?").bind(shiftTemplateId,version).first<ConfigRow>();
    return row?parseConfig(row):null;
  }
  async read(scope:StationShiftScope):Promise<StationShiftState>{
    const rows=(await this.db.prepare("SELECT version,phase,config_version,occurred_at FROM workforce_station_shift_transitions WHERE center_id=? AND shift_template_id=? AND work_date=? ORDER BY version").bind(scope.centerId,scope.shiftTemplateId,scope.workDate).all<TransitionRow>()).results;
    if(!rows.length)return {scope,version:0,status:"PENDING_OPEN"};
    const open=rows[0],close=rows[1];
    if(!open||open.version!==1||open.phase!=="OPEN"||rows.length>2)throw Error("STATION_STATE_INVALID");
    const config=await this.config(scope.shiftTemplateId,open.config_version);
    if(!config)throw Error("STATION_CONFIG_UNAVAILABLE");
    if(!close)return {scope,version:1,status:"OPEN",config,openedAt:open.occurred_at};
    if(close.version!==2||close.phase!=="CLOSE"||close.config_version!==open.config_version||close.occurred_at<open.occurred_at)throw Error("STATION_STATE_INVALID");
    return {scope,version:2,status:"CLOSED",config,openedAt:open.occurred_at,closedAt:close.occurred_at};
  }
}
