/** PAP-2432 / PAP-1746: independently admitted private Portfolio reads only. */
import {createRequestContext} from "../../app/request-context";
import {ParentAuthService} from "../../modules/identity/application/parent-auth-service";
import {ParentStudentAccessService} from "../../modules/identity/application/parent-student-access-service";
import {AFTERSCHOOL_PIN_SESSION_LIFETIME_MS} from "../../modules/identity/domain/parent-auth";
import {MemberPortfolioPublicationReader} from "../../modules/piner-post/application/member-portfolio-publication-reader";
import {R2PostAttachmentStorage} from "../../modules/piner-post/infrastructure/r2/r2-post-attachment-storage";
import {toErrorResponse} from "../../platform/errors/error-response";
import {parsePrivatePortfolioRoute} from "./private-portfolio-rpc-route";
import {createPrivatePortfolioReadComposition,isPrivatePortfolioRead} from "./private-portfolio-read-composition";

// Wrangler infers the tracked staging flag as optional literal "true". Keep
// transport inputs able to represent missing/disabled config for deny tests.
export type PrivatePortfolioEnv = Omit<Env,"PRIVATE_PORTFOLIO_READER_ENABLED"> & {
  PRIVATE_PORTFOLIO_READER_ENABLED?: string | undefined;
  PRIVATE_PORTFOLIO_READER_SERVICE_KEY?: string;
};
const headers = {"cache-control":"no-store","x-content-type-options":"nosniff"};
function error(status:number,message:string){return Response.json({error:{message}},{status,headers});}
async function equalSecret(expected:string,supplied:string){
  if(expected.length<32||expected.length>256||expected.length!==supplied.length)return false;
  const encode=new TextEncoder();
  const [a,b]=await Promise.all([expected,supplied].map(v=>crypto.subtle.digest("SHA-256",encode.encode(v))));
  const left=new Uint8Array(a!),right=new Uint8Array(b!);
  let difference=0;
  for(let i=0;i<left.length;i++)difference|=left[i]!^right[i]!;
  return difference===0;
}

/** Never mounted on Core fetch. The Identity Worker holds capability and bearer. */
export async function executePrivatePortfolioRequest(env:PrivatePortfolioEnv,request:Request,capability:string,clock:()=>Date=()=>new Date()):Promise<Response>{
  try{
    // This admission precedes auth, D1, publication and object storage work.
    if((env.APP_ENV!=="development"&&env.APP_ENV!=="staging")||env.PRIVATE_PORTFOLIO_READER_ENABLED!=="true"||!env.PRIVATE_PORTFOLIO_READER_SERVICE_KEY)
      return error(503,"Portfolio reader unavailable");
    if(typeof capability!=="string"||!await equalSecret(env.PRIVATE_PORTFOLIO_READER_SERVICE_KEY,capability))return error(401,"Portfolio request not authorized");
    const url=new URL(request.url),subjects=url.pathname==="/private/afterschool/portfolio/subjects";
    if(request.method!=="GET")return error(404,"Not found");
    const route=subjects?null:parsePrivatePortfolioRoute(url);
    if((subjects&&url.search!=="")||route===false)return error(400,"Invalid portfolio read");
    if(!subjects&&!route)return error(404,"Not found");
    if(route&&!isPrivatePortfolioRead(route.selection,route.operation))return error(400,"Invalid portfolio read");
    const token=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization")??"")?.[1];
    if(!token)return error(401,"Member authentication required");
    const auth=new ParentAuthService(env.DB,{deliver:()=>Promise.reject(new Error("Portfolio OTP delivery is not permitted"))},clock);
    const at=clock().toISOString(),principal=await auth.validateParentSession(token,at);
    const summary=await auth.getParentSessionSummary(principal);
    const issued=Date.parse(summary.issuedAt),expires=Date.parse(summary.expiresAt),now=Date.parse(at);
    if(principal.principalType!=="PARENT_USER"||summary.parentUserId!==principal.parentUserId||summary.sessionId!==principal.sessionId||
      !Number.isFinite(issued)||!Number.isFinite(expires)||issued>now||expires<=now||expires<=issued||expires-issued>AFTERSCHOOL_PIN_SESSION_LIFETIME_MS)
      return error(401,"Member authentication required");
    if(subjects){
      // Portfolio alone uses canonical Person/current Guardian authorization.
      // Center affiliation and enrollment are provenance, never entitlement.
      const access=new ParentStudentAccessService(env.DB);
      const students=await access.listStudentsAccessibleToParent(principal.parentUserId,at);
      const freshAt=clock().toISOString(),fresh=await auth.validateParentSession(token,freshAt);
      if(fresh.parentUserId!==principal.parentUserId||fresh.sessionId!==principal.sessionId||Date.parse(freshAt)>=expires)return error(401,"Member authentication required");
      const current=await access.listStudentsAccessibleToParent(fresh.parentUserId,freshAt);
      const ids=new Set(students.map(s=>s.id));
      return Response.json({data:current.filter(s=>ids.has(s.id))},{headers});
    }
    const bucket=env.MEMBER_MEDIA,identity=env.MEMBER_MEDIA_BUCKET_IDENTITY?.trim();
    if(!bucket||!identity)return error(503,"Portfolio storage unavailable");
    return await createPrivatePortfolioReadComposition(env.DB,auth,new MemberPortfolioPublicationReader(env.DB),new R2PostAttachmentStorage(bucket),identity,clock)(request,route!.selection,route!.operation);
  }catch(cause){
    const response=toErrorResponse(cause,createRequestContext(env.APP_ENV).requestId);
    return new Response(response.body,{status:response.status,headers:new Headers({...Object.fromEntries(response.headers),...headers})});
  }
}
