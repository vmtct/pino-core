import { parseCanonicalId, type CanonicalId } from "../../../platform/ids/canonical-id";
import type { PianoRepertoireClass, PianoRepertoireStatus } from "../domain/piano-catalog";

interface Row {
  path_id:string;
  path_code:string;
  path_display_name:string;
  item_id:string|null;
  item_code:string|null;
  item_title:string|null;
  repertoire_class:PianoRepertoireClass|null;
  item_status:PianoRepertoireStatus|null;
}

export interface PianoPracticeCatalogPath {
  id: CanonicalId<"path_program">;
  code: string;
  displayName: string;
  repertoireItems: Array<{
    id: CanonicalId<"piano_repertoire_item">;
    code: string;
    title: string;
    repertoireClass: PianoRepertoireClass;
    status: PianoRepertoireStatus;
  }>;
}

export class PianoPracticeCatalogReadService {
  constructor(private readonly db:D1Database) {}

  async activePaths():Promise<PianoPracticeCatalogPath[]>{
    const rows=(await this.db.prepare(`
      SELECT p.id path_id,p.code path_code,p.display_name path_display_name,
             i.id item_id,i.code item_code,i.title item_title,i.repertoire_class,i.status item_status
      FROM path_programs p
      LEFT JOIN piano_repertoire_items i ON i.path_program_id=p.id AND i.status<>'RETIRED'
      WHERE p.status='ACTIVE'
      ORDER BY p.display_name,p.id,i.sort_order,i.title,i.id
    `).all<Row>()).results;
    const paths=new Map<string,PianoPracticeCatalogPath>();
    for(const row of rows){
      let path=paths.get(row.path_id);
      if(!path){path={id:parseCanonicalId<"path_program">(row.path_id),code:row.path_code,displayName:row.path_display_name,repertoireItems:[]};paths.set(row.path_id,path);}
      if(row.item_id&&row.item_code&&row.item_title&&row.repertoire_class&&row.item_status)path.repertoireItems.push({id:parseCanonicalId<"piano_repertoire_item">(row.item_id),code:row.item_code,title:row.item_title,repertoireClass:row.repertoire_class,status:row.item_status});
    }
    return [...paths.values()];
  }
}
