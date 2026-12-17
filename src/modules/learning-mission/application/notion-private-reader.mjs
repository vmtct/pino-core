
/** PAP-2524 M2 source-only contract proof. Not mounted in Core/Team runtime. */
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id=(value)=>{ if(typeof value!=="string")return null;const s=value.replace(/-/g,""); if(!/^[0-9a-f]{32}$/i.test(s))return null;return s.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,"$1-$2-$3-$4-$5").toLowerCase(); };
export function parseNotionReference(value){
  if(typeof value!=="string"||value.length>2048)return null;
  if(id(value))return id(value);
  try{const u=new URL(value);if(u.protocol!=="https:"||u.username||u.password||u.port||!["notion.so","www.notion.so","app.notion.com"].includes(u.hostname))return null;
  const last=u.pathname.split("/").filter(Boolean).at(-1)??"";const match=last.match(/(?:^|-)([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
  return match?id(match[1]):null;}catch{return null;}
}
class ReaderError extends Error {constructor(code){super(code);this.code=code;}}
const fail=code=>{throw new ReaderError(code);};
const colors=new Set(["default","gray","brown","orange","yellow","green","blue","purple","pink","red", ...["gray","brown","orange","yellow","green","blue","purple","pink","red"].map(x=>x+"_background")]);
const runs=(arr)=>Array.isArray(arr)?arr.slice(0,100).map(x=>({text:typeof x?.plain_text==="string"?x.plain_text.slice(0,4000):"", ...(x?.annotations?.bold?{bold:true}:{}),...(x?.annotations?.italic?{italic:true}:{}),...(x?.annotations?.underline?{underline:true}:{}),...(x?.annotations?.strikethrough?{strike:true}:{}),...(x?.annotations?.code?{code:true}:{}),...(colors.has(x?.annotations?.color)?{color:x.annotations.color}:{})})):[];
const text=(arr)=>runs(arr).map(x=>x.text).join("");
const approvedBlock=(raw)=>raw && uuid.test(raw.id??"") && typeof raw.type==="string";
export function createNotionClient({token,version="2026-12-01",fetcher=fetch}){
 if(typeof token!=="string"||!token.trim())fail("LESSON_PROVIDER_NOT_CONFIGURED");
 const call=async(path)=>{const res=await fetcher("https://api.notion.com/v1/"+path,{headers:{Authorization:"Bearer "+token,"Notion-Version":version,Accept:"application/json"},redirect:"error"});
 if(res.status===429)fail("LESSON_RATE_LIMITED");if(res.status===401||res.status===403||res.status===404)fail("LESSON_SOURCE_UNAVAILABLE");if(!res.ok)fail("LESSON_PROVIDER_UNAVAILABLE");
 return res.json();};
 return {
  async page(pageId){if(!uuid.test(pageId))fail("LESSON_REFERENCE_INVALID");return call("pages/"+pageId);},
  async children(blockId,cursor){if(!uuid.test(blockId))fail("LESSON_REFERENCE_INVALID");const q=new URLSearchParams({page_size:"100"});if(cursor)q.set("start_cursor",cursor);return call("blocks/"+blockId+"/children?"+q.toString());}
 };
}
/** Authorize is an injected REAL Core guard in future wiring; mock only in proof.
 * It must return a source-bound, editorially admitted mapping or null.
 * A random page ID/URL cannot be supplied by the request.
 */
export function createPrivateLessonReader({authorizeMission,client,maxBlocks=500,maxDepth=8,maxRequests=100}){
 if(typeof authorizeMission!=="function"||!client)fail("LESSON_PROVIDER_NOT_CONFIGURED");
 return async function read(context){
  const grant=await authorizeMission(context);if(!grant||grant.admitted!==true||grant.missionId!==context.missionId||!uuid.test(context.missionId))fail("LESSON_FORBIDDEN");
  const pageId=parseNotionReference(grant.reference);if(!pageId)fail("LESSON_REFERENCE_INVALID");
  const page=await client.page(pageId);if(id(page?.id)!==pageId||page?.archived===true||page?.in_trash===true)fail("LESSON_SOURCE_UNAVAILABLE");
  let count=0,requests=1;const visited=new Set();
  const all=async(blockId,depth)=>{if(depth>maxDepth||visited.has(blockId))fail("LESSON_COMPLEXITY_LIMIT");visited.add(blockId);
   let out=[],cursor;const cursors=new Set();do{if(++requests>maxRequests)fail("LESSON_COMPLEXITY_LIMIT");const data=await client.children(blockId,cursor);
    if(!Array.isArray(data?.results))fail("LESSON_INVALID_PROVIDER_RESPONSE");for(const raw of data.results){if(++count>maxBlocks)fail("LESSON_COMPLEXITY_LIMIT");if(!approvedBlock(raw))fail("LESSON_INVALID_PROVIDER_RESPONSE");out.push(raw);}
    cursor=data.has_more===true?data.next_cursor:undefined;if(data.has_more===true&&(typeof cursor!=="string"||!cursor||cursors.has(cursor)))fail("LESSON_INVALID_PROVIDER_RESPONSE");if(cursor)cursors.add(cursor);
   }while(cursor);return out;};
  const normalize=async(raw,depth)=>{const t=raw.type,v=raw[t]??{}, base={id:raw.id},rich=runs(v.rich_text);
   const child=async()=> raw.has_children===true? Promise.all((await all(raw.id,depth+1)).map(x=>normalize(x,depth+1))):[];
   if(["paragraph","quote"].includes(t))return {...base,type:t,text:rich};
   if(/^heading_[123]$/.test(t))return {...base,type:"heading",level:Number(t.at(-1)),text:rich};
   if(["bulleted_list_item","numbered_list_item","toggle","to_do","callout"].includes(t)){const types={bulleted_list_item:"bullet",numbered_list_item:"numbered",toggle:"toggle",to_do:"todo",callout:"callout"};return {...base,type:types[t],text:rich,...(t==="to_do"?{checked:v.checked===true}:{}),...(t==="callout"&&v.icon?.type==="emoji"?{icon:String(v.icon.emoji).slice(0,20)}:{}),...(t==="callout"&&colors.has(v.color)?{color:v.color}:{}),children:await child()};}
   if(t==="divider"||t==="table_of_contents")return {...base,type:t==="divider"?"divider":"toc"};
   if(t==="column_list"){const cols=await all(raw.id,depth+1);return {...base,type:"columns",columns:await Promise.all(cols.map(async col=>{if(col.type!=="column")fail("LESSON_INVALID_PROVIDER_RESPONSE");return {children:await Promise.all((await all(col.id,depth+2)).map(x=>normalize(x,depth+2)))};}))};}
   if(t==="table"){const rs=await all(raw.id,depth+1);return {...base,type:"table",rows:rs.map(row=>{if(row.type!=="table_row")fail("LESSON_INVALID_PROVIDER_RESPONSE");return Array.isArray(row.table_row?.cells)?row.table_row.cells.slice(0,30).map(runs):[];}),columnHeader:v.has_column_header===true,rowHeader:v.has_row_header===true};}
   if(["image","file","pdf","video","audio"].includes(t))return {...base,type:t==="image"?"image":"file",caption:text(v.caption),...( ["file","file_upload","external"].includes(v.type)?{mediaPath:"/api/tos/lesson-plans/"+context.missionId+"/media/"+raw.id}:{} )};
   // Never return signed URLs, raw HTML, arbitrary iframe, or traverse child pages or databases.
   if(t==="child_page")return {...base,type:"page",title:String(v.title??"").slice(0,200)};
   if(t==="embed"||t==="bookmark"||t==="link_preview")return {...base,type:"embed",label:"Nội dung nhúng — cần kiểm tra provider"};
   return {...base,type:"unsupported",blockType:t.slice(0,100)};
  };
  const blocks=await Promise.all((await all(pageId,0)).map(x=>normalize(x,0)));
  const titleProperty=Object.values(page.properties??{}).find(x=>x?.type==="title");
  return {title:text(titleProperty?.title)||String(grant.title??"Giáo án").slice(0,200),blocks};
 };
}
