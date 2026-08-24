import {parseCanonicalId,type CanonicalId} from "../../../platform/ids/canonical-id";
import {validateCenterTimeZone} from "../domain/center";
interface Row{id:string;time_zone:string;status:"active"|"inactive"}
export class OpenStudioCenterReader{constructor(private readonly db:D1Database){}async get(id:CanonicalId<"center">){const row=await this.db.prepare(`SELECT id,time_zone,status FROM centers WHERE id=?`).bind(id).first<Row>();return row?{id:parseCanonicalId<"center">(row.id),timeZone:validateCenterTimeZone(row.time_zone),status:row.status}:null;}}
