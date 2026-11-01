/** PAP-1092: explicit authenticated HO/BO/TOS route for manually issued
 * walk-in Passes. Does not expose the legacy member/Session Pass writer.
 */
import type { RequestContext } from "../../../app/request-context";
import { AccessService } from "../../../modules/access-control/application/access-service";
import { StaffPasswordService } from "../../../modules/access-control/application/staff-password-service";
import { WorkforceStaffMemberAccessProofProvider } from "../../../modules/workforce/application/staff-member-access-proof-provider";
import { OpenStudioWalkinPassService, type WalkinPath } from "../../../modules/open-studio/application/open-studio-walkin-pass-service";
import { OpenStudioWalkinEvidenceService } from "../../../modules/open-studio/application/open-studio-walkin-evidence-service";
import { DomainError } from "../../../platform/errors/domain-error";
import { ErrorCode } from "../../../platform/errors/error-codes";
import { parseCanonicalId } from "../../../platform/ids/canonical-id";
import { boundedObjectBody, exactKeys } from "../bounded-json-body";

const ROOT="/v1/team/open-studio/walkin";
const MAX_BODY=8000;
const MAX_EVIDENCE_BODY=11_200_000;
type Surface="BO"|"TOS";
const reject=(message:string,status:400|401|403|404|405):never=>{throw new DomainError({
 code:status===401?ErrorCode.AccessStaffPasswordSessionInvalid:status===403?ErrorCode.AccessSurfaceDenied:
   status===404?ErrorCode.NotFound:status===405?ErrorCode.MethodNotAllowed:ErrorCode.InvalidInput,
 message,httpStatus:status,category:status===401?"unauthorized":status===403?"forbidden":status===404?"not_found":"validation"
})};
function surface(request:Request,env:Env):Surface {
 const host=new URL(request.url).hostname.toLowerCase();
 if(host==="tos.pinohouse.art")return "TOS";
 if(host==="bo.pinohouse.art"||host==="ho.pinohouse.art")return "BO";
 // Development-only proxy header, not trusted in Production.
 if(env.APP_ENV!=="production"){
  const source=request.headers.get("x-pino-team-surface")?.toUpperCase();
  if(source==="BO"||source==="TOS")return source;
 }
 return reject("Request must originate from an approved Team surface",403);
}
function identifier(value:unknown):string {
 if(typeof value!=="string")return reject("Canonical ID required",400);
 try{return parseCanonicalId(value)}catch{return reject("Canonical ID required",400)}
}
function required(value:unknown,max=120):string {
 if(typeof value!=="string"||!value.trim()||value.trim().length>max)return reject("Invalid required text",400);
 return value.trim();
}
function pathCode(value:unknown):WalkinPath {
 if(value==="AC"||value==="LPP"||value==="LPA"||value==="PH")return value;
 return reject("Choose AC/LPP/LPA/PH",400);
}
function output(data:unknown,status=200):Response {
 return Response.json({data},{status,headers:{"cache-control":"no-store"}});
}
function token(request:Request):string {
 const match=/^Bearer\s+([^\s]+)$/i.exec(request.headers.get("authorization")?.trim()??"");
 if(!match)return reject("Staff session is required",401);
 return match[1]!;
}
export async function teamOpenStudioWalkin(request:Request,env:Env,context:RequestContext):Promise<Response|null>{
 void context;
 const url=new URL(request.url);
 if(url.pathname!==ROOT&&!url.pathname.startsWith(ROOT+"/"))return null;
 const method=request.method,suffix=url.pathname.slice(ROOT.length);
 const app=surface(request,env);
 const pepper=(env as Env & {STAFF_PASSWORD_PEPPER?:string}).STAFF_PASSWORD_PEPPER;
 if(!pepper)return reject("Staff authentication is unavailable",403);
 const principal=await new StaffPasswordService(env.DB,pepper).resolve(token(request));
 const access=new AccessService(env.DB);
 const service=new OpenStudioWalkinPassService(env.DB);
 const ensureBo=async()=>{
  if(app!=="BO")reject("This operation requires BO/HO",403);
  await access.authorizeSurfaceEntry(principal,"BO");
 };
 const ensureTos=async(centerId:string)=>{
  if(app!=="TOS")reject("This operation requires TOS",403);
  if(!principal.staffMemberId)return reject("Active staff identity required for reception",403);
  const proof=await new WorkforceStaffMemberAccessProofProvider(env.DB).getProof(principal.staffMemberId);
  await access.authorizeSurface(principal,"TOS",{centerId:parseCanonicalId<"center">(centerId)},proof);
 };
 if(suffix==="/inventory"&&method==="GET"){
  await ensureBo();
  const center=url.searchParams.get("centerId"),limit=Number(url.searchParams.get("limit")??"100");
  await access.authorize(principal,"open_studio.walkin_pass.manage",center?{centerId:parseCanonicalId<"center">(identifier(center))}:{});
  return output(await service.inventory({centerId:center,limit}));
 }
 if(suffix==="/history"&&method==="GET"){
  await ensureBo();
  if([...url.searchParams.keys()].some(k=>!["passId","centerId"].includes(k)||url.searchParams.getAll(k).length!==1))
    return reject("Invalid Pass history query",400);
  const passId=identifier(url.searchParams.get("passId"));
  const centerId=identifier(url.searchParams.get("centerId"));
  await access.authorize(principal,"open_studio.walkin_pass.manage",
    {centerId:parseCanonicalId<"center">(centerId)});
  return output(await service.history({passId,centerId}));
 }
 if(suffix==="/batches"&&method==="POST"){
  await ensureBo();await access.authorize(principal,"open_studio.walkin_pass.manage",{}); // GLOBAL only
  const body=await boundedObjectBody(request,MAX_BODY);exactKeys(body,["name","quantity"]);
  return output(await service.createBatch({name:required(body.name,90),quantity:Number(body.quantity),actorId:principal.userId}),201);
 }
 if(suffix==="/assign"&&method==="POST"){
  await ensureBo();
  const body=await boundedObjectBody(request,MAX_BODY);exactKeys(body,["parentId","centerId","path"]);
  const centerId=identifier(body.centerId);
  await access.authorize(principal,"open_studio.walkin_pass.manage",{centerId:parseCanonicalId<"center">(centerId)});
  return output(await service.assign({parentId:identifier(body.parentId),centerId,path:pathCode(body.path),actorId:principal.userId}));
 }
 if(suffix==="/parent-center-proofs"&&method==="POST"){
  await ensureBo();
  const body=await boundedObjectBody(request,MAX_BODY);
  exactKeys(body,["parentId","centerId","contactIdentifierId","requestId","confirmedContact"]);
  const centerId=identifier(body.centerId);
  await access.authorize(principal,"open_studio.walkin_pass.manage",
   {centerId:parseCanonicalId<"center">(centerId)});
  if(body.confirmedContact!==true)reject("Verified holder contact confirmation required",400);
  return output(await service.verifyParentCenter({
   parentId:identifier(body.parentId),centerId,contactIdentifierId:identifier(body.contactIdentifierId),
   actorId:principal.userId,requestId:identifier(body.requestId),confirmedContact:true
  }),201);
 }
 if(suffix==="/parent-center-proofs/revoke"&&method==="POST"){
  await ensureBo();
  const body=await boundedObjectBody(request,MAX_BODY);
  exactKeys(body,["proofId","centerId"]);
  const centerId=identifier(body.centerId);
  await access.authorize(principal,"open_studio.walkin_pass.manage",
   {centerId:parseCanonicalId<"center">(centerId)});
  return output(await service.revokeParentCenter({
   proofId:identifier(body.proofId),centerId,actorId:principal.userId
  }));
 } if(suffix==="/revoke"&&method==="POST"){
  await ensureBo();
  const body=await boundedObjectBody(request,MAX_BODY);exactKeys(body,["passId","centerId"]);
  const centerId=body.centerId===undefined?null:identifier(body.centerId);
  // Passes in shared AVAILABLE stock have no Center, so remain GLOBAL-only.
  // Center operators explicitly bind authorization and the conditional mutation to one Center.
  await access.authorize(principal,"open_studio.walkin_pass.manage",
    centerId?{centerId:parseCanonicalId<"center">(centerId)}:{});
  return output(await service.revoke({passId:identifier(body.passId),actorId:principal.userId,centerId}));
 }
 if(suffix==="/lookup"&&method==="GET"){
  const centerId=identifier(url.searchParams.get("centerId"));
  await ensureTos(centerId);
  await access.authorize(principal,"open_studio.walkin_pass.manage",{centerId:parseCanonicalId<"center">(centerId)});
  return output(await service.lookup({code:required(url.searchParams.get("code"),30),centerId}));
 }
 if(suffix==="/evidence"&&method==="POST"){
  const body=await boundedObjectBody(request,MAX_EVIDENCE_BODY);
  exactKeys(body,["code","centerId","mimeType","base64","capturedWithConsent"]);
  const centerId=identifier(body.centerId);
  await ensureTos(centerId);
  await access.authorize(principal,"open_studio.walkin_pass.consume",{centerId:parseCanonicalId<"center">(centerId)});
  if(!principal.staffMemberId)return reject("Active Staff identity required",403);
  return output(await new OpenStudioWalkinEvidenceService(env.DB,env.MEMBER_MEDIA).store({
   code:required(body.code,30),centerId,actorId:principal.userId,staffMemberId:principal.staffMemberId,
   capturedWithConsent:body.capturedWithConsent===true,mimeType:body.mimeType,base64:body.base64
  }),201);
 }
 if(suffix==="/consume"&&method==="POST"){
  const body=await boundedObjectBody(request,MAX_BODY);
  exactKeys(body,["code","centerId","shiftId","studentId","manualChildName","confirmedHolder","evidenceReceiptId"]);
  const centerId=identifier(body.centerId);
  await ensureTos(centerId);
  await access.authorize(principal,"open_studio.walkin_pass.consume",{centerId:parseCanonicalId<"center">(centerId)});
  if(body.confirmedHolder!==true)reject("The receptionist must verify the Pass holder",400);
  if(!principal.staffMemberId)return reject("Active Staff identity required",403);
  return output(await service.consume({
   code:required(body.code,30),centerId,actorId:principal.userId,staffMemberId:principal.staffMemberId,
   shiftId:body.shiftId===undefined||body.shiftId===null?null:identifier(body.shiftId),confirmedHolder:true,
   evidenceReceiptId:identifier(body.evidenceReceiptId),
   studentId:body.studentId===null||body.studentId===undefined?null:identifier(body.studentId),
   manualChildName:body.manualChildName===undefined||body.manualChildName===null?null:required(body.manualChildName,120)
  }));
 }
 return reject("Walk-in Pass route is unavailable",method==="GET"||method==="POST"?404:405);
}
