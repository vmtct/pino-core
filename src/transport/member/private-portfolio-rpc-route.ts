/** PAP-2432: private service binding read grammar; never a public HTTP route. */
const paths = new Map<string,"list"|"detail"|"media">([
 ["/private/afterschool/portfolio/list","list"],
 ["/private/afterschool/portfolio/detail","detail"],
 ["/private/afterschool/portfolio/media","media"],
]);

export function parsePrivatePortfolioRoute(url:URL){
 const kind=paths.get(url.pathname);
 if(!kind)return null;
 const q=url.searchParams, keys=[...q.keys()];
 const programKey=q.get("program");
 const selection=programKey==="AFTERSCHOOL"?{programKey,studentId:q.get("studentId")}:programKey==="MYTIME"?{programKey}:null;
 if(!selection)return false;
 const expected=["program",...(programKey==="AFTERSCHOOL"?["studentId"]:[])];
 const exact=(extra:string[])=>keys.length===expected.length+extra.length&&
  [...expected,...extra].every(k=>q.getAll(k).length===1);
 const integer=(k:string)=>{const v=q.get(k);return v&&/^[1-9][0-9]*$/.test(v)?Number(v):NaN;};
 if(kind==="detail")return exact(["postId"])?{selection,operation:{kind,postId:q.get("postId")}}:false;
 if(kind==="media")return exact(["postId","attachmentId","editorialVersion"])?
  {selection,operation:{kind,postId:q.get("postId"),attachmentId:q.get("attachmentId"),editorialVersion:integer("editorialVersion")}}:false;
 const cursorKeys=["cursorPostId","cursorOccurredAt","cursorEditorialVersion"];
 const cursor=cursorKeys.some(k=>q.has(k));
 if(!exact(["limit",...(cursor?cursorKeys:[])]))return false;
 return {selection,operation:{kind,limit:integer("limit"),cursor:cursor?{postId:q.get("cursorPostId"),occurredAt:q.get("cursorOccurredAt"),editorialVersion:integer("cursorEditorialVersion")}:null}};
}
