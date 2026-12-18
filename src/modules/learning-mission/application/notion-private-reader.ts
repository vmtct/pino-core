/** PAP-2524: bounded, read-only Notion normalization; no provider URLs returned. */
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const objectRecord=(value:unknown):Record<string,unknown>=>value!==null&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:{};
const array=(value:unknown):unknown[]=>Array.isArray(value)?value as unknown[]:[];
const string=(value:unknown):string=>typeof value==="string"?value:"";
const id=(value:unknown):string|null=>{
 if(typeof value!=="string")return null;const s=value.replace(/-/g,"");if(!/^[0-9a-f]{32}$/i.test(s))return null;
 return s.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,"$1-$2-$3-$4-$5").toLowerCase();
};
export function parseNotionReference(value:unknown):string|null{
 if(typeof value!=="string"||value.length>2048)return null;
 const direct=id(value);if(direct)return direct;
 try{const u=new URL(value);if(u.protocol!=="https:"||u.username||u.password||u.port||!["notion.so","www.notion.so","app.notion.com"].includes(u.hostname))return null;
 const match=(u.pathname.split("/").filter(Boolean).at(-1)??"").match(/(?:^|-)([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
 return match?id(match[1]):null;}catch{return null;}
}
export class LessonReaderError extends Error{constructor(public readonly code:string){super(code);}}
function fail(code:string):never{throw new LessonReaderError(code);}
const colors=new Set(["default","gray","brown","orange","yellow","green","blue","purple","pink","red",...["gray","brown","orange","yellow","green","blue","purple","pink","red"].map(x=>x+"_background")]);
type RichRun={text:string;bold?:true;italic?:true;underline?:true;strike?:true;code?:true;color?:string};
const runs=(value:unknown):RichRun[]=>array(value).slice(0,100).map(item=>{
 const x=objectRecord(item),a=objectRecord(x.annotations),color=string(a.color);
 return {text:string(x.plain_text).slice(0,4000),...(a.bold===true?{bold:true as const}:{}),...(a.italic===true?{italic:true as const}:{}),...(a.underline===true?{underline:true as const}:{}),...(a.strikethrough===true?{strike:true as const}:{}),...(a.code===true?{code:true as const}:{}),...(colors.has(color)?{color}:{})};
});
const text=(value:unknown)=>runs(value).map(x=>x.text).join("");
export interface ProviderClient{page(id:string):Promise<unknown>;children(id:string,cursor?:string):Promise<unknown>}
export type NormalizedBlock={id:string;type:string;text?:RichRun[];level?:number;checked?:boolean;icon?:string;color?:string;children?:NormalizedBlock[];columns?:{children:NormalizedBlock[];widthRatio?:number}[];rows?:RichRun[][][];columnHeader?:boolean;rowHeader?:boolean;caption?:string;mediaPath?:string;title?:string;label?:string;blockType?:string};
export interface NormalizedLesson{title:string;blocks:NormalizedBlock[]}
type RawBlock=Record<string,unknown>&{id:string;type:string};
function rawBlock(value:unknown):RawBlock{
 const r=objectRecord(value);if(typeof r.id!=="string"||!uuid.test(r.id)||typeof r.type!=="string")fail("LESSON_INVALID_PROVIDER_RESPONSE");
 return {...r,id:r.id,type:r.type};
}
export function createPrivateLessonReader<C extends {missionId:string}>({authorizeMission,client,maxBlocks=500,maxDepth=8,maxRequests=100}:{authorizeMission:(context:C)=>Promise<{missionId:string;reference:string;admitted:boolean;title?:string}|null>;client:ProviderClient;maxBlocks?:number;maxDepth?:number;maxRequests?:number}){
 if(typeof authorizeMission!=="function"||!client)fail("LESSON_PROVIDER_NOT_CONFIGURED");
 return async function read(context:C):Promise<NormalizedLesson>{
  const grant=await authorizeMission(context);if(!grant||grant.admitted!==true||grant.missionId!==context.missionId||!uuid.test(context.missionId))fail("LESSON_FORBIDDEN");
  const pageId=parseNotionReference(grant.reference);if(!pageId)fail("LESSON_REFERENCE_INVALID");
  const page=objectRecord(await client.page(pageId));if(id(page.id)!==pageId||page.archived===true||page.in_trash===true)fail("LESSON_SOURCE_UNAVAILABLE");
  let count=0,requests=1;const visited=new Set<string>();
  const all=async(blockId:string,depth:number):Promise<RawBlock[]>=>{
   if(depth>maxDepth||visited.has(blockId))fail("LESSON_COMPLEXITY_LIMIT");visited.add(blockId);
   const out:RawBlock[]=[];let cursor:string|undefined;const cursors=new Set<string>();
   do{if(++requests>maxRequests)fail("LESSON_COMPLEXITY_LIMIT");const data=objectRecord(await client.children(blockId,cursor));
    if(!Array.isArray(data.results))fail("LESSON_INVALID_PROVIDER_RESPONSE");
    for(const item of array(data.results)){if(++count>maxBlocks)fail("LESSON_COMPLEXITY_LIMIT");out.push(rawBlock(item));}
    if(data.has_more===true){const next=data.next_cursor;if(typeof next!=="string"||!next||cursors.has(next))fail("LESSON_INVALID_PROVIDER_RESPONSE");cursors.add(next);cursor=next;}else cursor=undefined;
   }while(cursor);return out;
  };
  const normalize=async(raw:RawBlock,depth:number):Promise<NormalizedBlock>=>{
   const t=raw.type,v=objectRecord(raw[t]),base={id:raw.id},rich=runs(v.rich_text);
   const child=async()=>raw.has_children===true?Promise.all((await all(raw.id,depth+1)).map(x=>normalize(x,depth+1))):[];
   if(t==="paragraph"||t==="quote")return {...base,type:t,text:rich};
   if(/^heading_[123]$/.test(t))return {...base,type:"heading",level:Number(t.at(-1)),text:rich};
   const listTypes:Record<string,string>={bulleted_list_item:"bullet",numbered_list_item:"numbered",toggle:"toggle",to_do:"todo",callout:"callout"};
   const listType=listTypes[t];
   if(listType){const icon=objectRecord(v.icon),color=string(v.color);return {...base,type:listType,text:rich,...(t==="to_do"?{checked:v.checked===true}:{}),...(t==="callout"&&icon.type==="emoji"?{icon:string(icon.emoji).slice(0,20)}:{}),...(t==="callout"&&colors.has(color)?{color}:{}),children:await child()};}
   if(t==="divider"||t==="table_of_contents")return {...base,type:t==="divider"?"divider":"toc"};
   if(t==="column_list"){const cols=await all(raw.id,depth+1);return {...base,type:"columns",columns:await Promise.all(cols.map(async col=>{
    if(col.type!=="column")fail("LESSON_INVALID_PROVIDER_RESPONSE");const width=objectRecord(col.column).width_ratio;
    return {children:await Promise.all((await all(col.id,depth+2)).map(x=>normalize(x,depth+2))),...(typeof width==="number"&&Number.isFinite(width)&&width>0&&width<=1?{widthRatio:width}:{})};
   }))};}
   if(t==="table"){const rows=await all(raw.id,depth+1);return {...base,type:"table",rows:rows.map(row=>{if(row.type!=="table_row")fail("LESSON_INVALID_PROVIDER_RESPONSE");return array(objectRecord(row.table_row).cells).slice(0,30).map(runs);}),columnHeader:v.has_column_header===true,rowHeader:v.has_row_header===true};}
   if(["image","file","pdf","video","audio"].includes(t))return {...base,type:t==="image"?"image":"file",caption:text(v.caption),...(["file","file_upload","external"].includes(string(v.type))?{mediaPath:"/api/tos/lesson-plans/"+context.missionId+"/media/"+raw.id}:{})};
   if(t==="child_page")return {...base,type:"page",title:string(v.title).slice(0,200)};
   if(t==="embed"||t==="bookmark"||t==="link_preview")return {...base,type:"embed",label:"N\u1ed9i dung nh\u00fang \u2014 c\u1ea7n ki\u1ec3m tra provider"};
   return {...base,type:"unsupported",blockType:t.slice(0,100)};
  };
  const blocks=await Promise.all((await all(pageId,0)).map(x=>normalize(x,0)));
  const titleProperty=Object.values(objectRecord(page.properties)).map(objectRecord).find(x=>x.type==="title");
  return {title:text(titleProperty?.title)||(grant.title??"Gi\u00e1o \u00e1n").slice(0,200),blocks};
 };
}
