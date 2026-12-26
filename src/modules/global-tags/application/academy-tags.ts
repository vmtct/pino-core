import assignments from './academy-tags.json';

export async function academyTags(db:D1Database) {
  const active = await db.prepare("SELECT id,tag_key AS key FROM global_tag_definitions WHERE status='ACTIVE' AND tag_key IN ('tr','se')")
    .all<{id:string;key:'tr'|'se'}>();
  const tags = new Map<string,string | null>(Object.entries(assignments));
  return (code:string) => active.results.find(tag=>tag.key===tags.get(code)) ?? null;
}
