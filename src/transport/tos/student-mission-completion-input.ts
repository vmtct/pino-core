/**
 * PAP-1682 / PAP-1676 (MISSION-ASSIGNMENT)
 * Browser GET cannot carry JSON bodies. Normalize its strict Classroom scope
 * from URL query parameters while keeping POST writes JSON-body-only.
 */
const scopeFields = ['centerId','studentId','runningClassId','localDate','teachingContextKey'] as const;

export function missionCompletionHttpPayload(
 method: 'GET'|'POST',
 rawPath: string,
 body: unknown,
): Record<string,unknown> {
 const url=new URL(rawPath.replace(/^\/+/,''),'https://core.local.invalid/');
 if(method==='POST'){
  if(url.search)throw new Error('MISSION_COMPLETION_WRITE_QUERY_FORBIDDEN');
  if(body===null||typeof body!=='object'||Array.isArray(body))
   throw new Error('MISSION_COMPLETION_BODY_REQUIRED');
  return {...body as Record<string,unknown>};
 }
 if(body!==undefined&&body!==null&&
    (typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==0))
  throw new Error('MISSION_COMPLETION_GET_BODY_FORBIDDEN');
 const entries=[...url.searchParams.entries()];
 if(entries.some(([key])=>!scopeFields.includes(key as typeof scopeFields[number])))
  throw new Error('MISSION_COMPLETION_QUERY_FIELD_INVALID');
 if(new Set(entries.map(([key])=>key)).size!==entries.length)
  throw new Error('MISSION_COMPLETION_QUERY_DUPLICATE');
 return Object.fromEntries(entries);
}
