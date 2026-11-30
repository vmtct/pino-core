// Support-only route grammar. Subject/program scope comes from persisted authority.
import type {PersonViewSelection} from "../../modules/access-control/application/person-view-eligibility";
import type {PortfolioPageCursor} from "../../modules/piner-post/application/member-portfolio-publication-reader";
import {isPrivatePortfolioRead} from "../member/private-portfolio-read-composition";

export type SupportReadOperation=
  |Readonly<{kind:"profile.get_self"}>
  |Readonly<{kind:"directory.list_center"}>
  |Readonly<{kind:"list";limit:number;cursor:Readonly<PortfolioPageCursor>|null}>
  |Readonly<{kind:"detail";postId:string}>
  |Readonly<{kind:"media";postId:string;attachmentId:string;editorialVersion:number}>;

export function parsePersonViewReadRoute(surface:PersonViewSelection["surface"],url:URL):SupportReadOperation|null {
  if(url.hash||url.search.length>1024)return null;
  if(surface==="TOS")return url.pathname==="/support/view/profile"&&!url.search?Object.freeze({kind:"profile.get_self"}):null;
  if(surface==="BO")return url.pathname==="/support/view/directory"&&!url.search?Object.freeze({kind:"directory.list_center"}):null;
  if(surface!=="PINER"||url.pathname!=="/support/view/portfolio")return null;
  const q=url.searchParams,keys=[...q.keys()];
  const exact=(names:string[])=>keys.length===names.length&&names.every(k=>q.getAll(k).length===1);
  const number=(key:string)=>{const raw=q.get(key);return raw&&/^[1-9][0-9]*$/.test(raw)?Number(raw):NaN;};
  const kind=q.get("kind");
  let op:SupportReadOperation|null=null;
  if(kind==="detail"&&exact(["kind","postId"]))op={kind,postId:q.get("postId")??""};
  if(kind==="media"&&exact(["kind","postId","attachmentId","editorialVersion"]))op={kind,postId:q.get("postId")??"",attachmentId:q.get("attachmentId")??"",editorialVersion:number("editorialVersion")};
  if(kind==="list"){
    const cursorKeys=["cursorPostId","cursorOccurredAt","cursorEditorialVersion"];
    const hasCursor=cursorKeys.some(k=>q.has(k));
    if(exact(["kind","limit",...(hasCursor?cursorKeys:[])]))op={kind,limit:number("limit"),cursor:hasCursor?Object.freeze({postId:q.get("cursorPostId")??"",occurredAt:q.get("cursorOccurredAt")??"",editorialVersion:number("cursorEditorialVersion")}):null};
  }
  // The existing validator checks operation grammar identically for both programs.
  // This fixed validation shape is not an entitlement or a requested program.
  return op&&isPrivatePortfolioRead({programKey:"MYTIME"},op)?Object.freeze(op):null;
}
