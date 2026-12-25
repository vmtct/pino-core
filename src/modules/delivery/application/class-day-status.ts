// Public classroom metadata only. The caller supplies the already authorized day roster.
export async function readClassDayStatus(db:Env['DB'],centerId:string,localDate:string,visible:string[]){
  const result=new Map<string,{openedAt:string;openedBy:string;closedAt:string|null;closedBy:string|null}|null>();
  for(const id of visible)result.set(id,null);
  if(!result.size)return result;
  const rows=await db.prepare(`
    SELECT o.running_class_id AS classId, o.opened_at AS openedAt, opener.display_label AS openedBy,
           e.occurred_at AS closedAt, closer.display_label AS closedBy
    FROM delivery_class_opening_receipts o
    LEFT JOIN workforce_staff_members opener ON opener.id=o.opened_by_staff_id
    LEFT JOIN delivery_class_closing_events e ON e.opening_receipt_id=o.receipt_id
      AND e.center_id=o.center_id AND e.kind='CLOSED' AND e.version=1
    LEFT JOIN workforce_staff_members closer ON closer.id=e.actor_staff_id
    WHERE o.center_id=? AND o.local_date=?
  `).bind(centerId,localDate).all<{classId:string;openedAt:string;openedBy:string|null;closedAt:string|null;closedBy:string|null}>();
  for(const row of rows.results){
    if(result.has(row.classId))result.set(row.classId,{
      openedAt:row.openedAt,openedBy:row.openedBy??"—",closedAt:row.closedAt,closedBy:row.closedBy,
    });
  }
  return result;
}
