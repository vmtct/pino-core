export async function centralTagWriterInstalled(db:D1Database):Promise<boolean> {
  const schema=await db.prepare(`SELECT count(*) AS found FROM sqlite_schema WHERE
    (type='table' AND name IN ('global_tag_association_versions','global_tag_write_permits'))
    OR (type='trigger' AND name IN ('global_tag_require_central_insert','global_tag_require_central_delete'))`)
    .first<{found:number}>();
  return schema?.found===4;
}
