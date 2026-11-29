// PAP-2454: unmounted support-only adapter. A trusted private transport must
// establish the actual support session before constructing this closure.
// Never accept authority, target, or ordinary Founder/member credentials from a request.
import type {PersonViewBoundSessionControl} from "../../modules/access-control/application/person-view-bound-session-control";
import type {MemberPortfolioPublicationReader,PortfolioPageCursor} from "../../modules/piner-post/application/member-portfolio-publication-reader";
import type {AfterschoolScopeCandidate} from "../../modules/piner-post/application/member-portfolio-scope-candidate";
import type {MyTimePortfolioPersonScope} from "../../modules/identity/application/mytime-portfolio-person-session-scope";
import {isCanonicalId} from "../../platform/ids/canonical-id";
import {isPrivatePortfolioRead} from "../member/private-portfolio-read-composition";

type Authority=Awaited<ReturnType<PersonViewBoundSessionControl["requireRead"]>>;
type Reader=Pick<MemberPortfolioPublicationReader,"listAfterschool"|"listMyTime"|"read"|"readMedia">;
type Storage=Parameters<Reader["readMedia"]>[2];
type Operation={kind:"list";limit:number;cursor:PortfolioPageCursor|null}|{kind:"detail";postId:string}|{kind:"media";postId:string;attachmentId:string;editorialVersion:number};
type Scope=AfterschoolScopeCandidate|MyTimePortfolioPersonScope;
const headers={"cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"no-referrer"};
function error(status:number,message:string){return Response.json({error:{message}},{status,headers});}
function project(a:Authority):Scope|null {
  const {selection,readScope}=a.target;
  if(!isCanonicalId(a.sessionId)||!isCanonicalId(a.actorUserId)||selection.surface!=="PINER"||
     readScope.kind!=="PINER_PRIVATE_PORTFOLIO"||selection.program!==readScope.program||
     !isCanonicalId(readScope.subjectPersonId))return null;
  if(selection.program==="AFTERSCHOOL"){
    if(readScope.program!=="AFTERSCHOOL"||readScope.studentId!==selection.studentId||!isCanonicalId(readScope.studentId))return null;
    return {programKey:"AFTERSCHOOL",personId:readScope.subjectPersonId,studentId:readScope.studentId};
  }
  if(readScope.program!=="MYTIME"||readScope.studentId!==null||readScope.subjectPersonId!==selection.personId)return null;
  return {programKey:"MYTIME",personId:readScope.subjectPersonId};
}
export function createPersonViewPortfolioRead(
  requireCurrent:()=>Promise<Authority>,
  reader:Reader,storage:Storage,expectedBucket:string,
){
  // A new closure is created per admitted operation. Raw operation cannot select a subject.
  return async(method:string,rawOperation:unknown):Promise<Response>=>{
    if(method!=="GET")return error(405,"Method not allowed");
    try{
      const initial=await requireCurrent(),scope=project(initial);
      if(!scope)return error(403,"Support read denied");
      const selection=scope.programKey==="AFTERSCHOOL"?{programKey:scope.programKey,studentId:scope.studentId}:{programKey:scope.programKey};
      if(!isPrivatePortfolioRead(selection,rawOperation))return error(400,"Invalid support read");
      // Existing strict grammar rejected extra keys, unsupported operations and malformed cursors.
      const parsed=rawOperation as Operation;
      const op:Operation=parsed.kind==="list"?{...parsed,cursor:parsed.cursor?{...parsed.cursor}:null}:{...parsed};
      const binding=JSON.stringify(initial);
      const fresh=async():Promise<Scope|null>=>{
        const current=await requireCurrent();
        if(JSON.stringify(current)!==binding)return null;
        return project(current);
      };
      if(op.kind==="list"){
        const data=scope.programKey==="AFTERSCHOOL"
          ?await reader.listAfterschool(async()=>{const s=await fresh();return s?.programKey==="AFTERSCHOOL"?s:null;},op.limit,op.cursor)
          :await reader.listMyTime(async()=>{const s=await fresh();return s?.programKey==="MYTIME"?s:null;},op.limit,op.cursor);
        if(data===null||!await fresh())return error(404,"Portfolio unavailable");
        return Response.json({data},{headers});
      }
      if(op.kind==="detail"){
        const data=await reader.read(op.postId,fresh);
        if(data===null||!await fresh())return error(404,"Portfolio unavailable");
        return Response.json({data},{headers});
      }
      if(!expectedBucket.trim())return error(503,"Portfolio unavailable");
      const media=await reader.readMedia({postId:op.postId,attachmentId:op.attachmentId,editorialVersion:op.editorialVersion},fresh,storage,expectedBucket);
      if(media===null||!await fresh())return error(404,"Portfolio unavailable");
      return new Response(media.bytes,{headers:{...headers,"content-type":media.mimeType}});
    }catch{
      // Fail closed without exposing private provider, credential or object metadata.
      return error(403,"Support read denied");
    }
  };
}
