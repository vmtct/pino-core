/** PAP-2087 / PNR-ITEM-CRUD — canonical immutable published rarity, not an authorization boundary. */
export type PinoriaItemRarity=3|4|5;
export function isPinoriaItemRarity(value:unknown):value is PinoriaItemRarity{return value===3||value===4||value===5;}
export function resolveItemRarity(input:unknown,previous:PinoriaItemRarity|null=null):PinoriaItemRarity|null{
 if(input===undefined)return previous;
 if(input===null||isPinoriaItemRarity(input))return input;
 throw Error("PINORIA_ITEM_INVALID_RARITY");
}
export function readCanonicalSnapshotRarity(snapshot:unknown):PinoriaItemRarity|null{
 if(!snapshot||typeof snapshot!=="object"||Array.isArray(snapshot))return null;
 const row=snapshot as Record<string,unknown>;
 return row.status==="PUBLISHED"&&(row.type==="WEARABLE"||row.type==="ACCESSORY")&&isPinoriaItemRarity(row.rarity)?row.rarity:null;
}
export class CanonicalPublishedItemRarity{
 constructor(private readonly db:D1Database){}
 // Current CAS head must itself be published; an UPDATED pending draft is never a published revision.
 async read(itemId:string,revision:number,revisionId:string):Promise<PinoriaItemRarity|null>{
  if(!Number.isSafeInteger(revision)||revision<1)return null;
  const row=await this.db.prepare(`SELECT r.snapshot_json,i.item_type FROM pinoria_items i
    JOIN pinoria_item_revisions r ON r.item_id=i.id AND r.revision=i.revision
    WHERE i.id=? AND i.revision=? AND r.id=? AND i.status='PUBLISHED'
    AND i.item_type IN ('WEARABLE','ACCESSORY') AND r.action='PUBLISHED'`)
    .bind(itemId,revision,revisionId).first<{snapshot_json:string;item_type:string}>();
  if(!row)return null;
  try{const snapshot=JSON.parse(row.snapshot_json) as unknown;if(!snapshot||typeof snapshot!=="object"||!("type" in snapshot)||snapshot.type!==row.item_type)return null;return readCanonicalSnapshotRarity(snapshot);}catch{return null;}
 }
}
