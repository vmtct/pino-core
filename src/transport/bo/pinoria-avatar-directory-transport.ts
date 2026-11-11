import { avatarDirectoryInput, PinoriaAvatarDirectoryReadService } from "../../app/pinoria-avatar-directory-read-service";
import { PinoriaSelfService } from "../../modules/pinoria/application/pinoria-self-service";
import { normalizePinoriaSelfNickname } from "../../modules/pinoria/application/pinoria-self-nickname";
import type { RequestContext } from "../../app/request-context";
import type { AccessService } from "../../modules/access-control/application/access-service";
import type { AccessPrincipal } from "../../modules/access-control/domain/types";
import { DomainError } from "../../platform/errors/domain-error";
import { ErrorCode } from "../../platform/errors/error-codes";
import type { BoAccessRequest } from "./bo-transport";
import { parseCanonicalId } from "../../platform/ids/canonical-id";

export async function dispatchPinoriaAvatarDirectoryTransport(env: Env, context: RequestContext, access: AccessService, principal: AccessPrincipal, request: BoAccessRequest) {
  const path = request.path.replace(/^\/+|\/+$/g, "");
  if (path !== "pinoria/avatars" && !path.startsWith("pinoria/avatars/")) return null;
  if (request.resource && Object.keys(request.resource).some(key => key !== "centerId")) throw new DomainError({ code: ErrorCode.InvalidInput, message: "Unsupported resource scope", category: "validation", httpStatus: 400 });
  const centerId = request.resource?.centerId ? parseCanonicalId<"center">(request.resource.centerId) : null;
  const scope = centerId ? { centerId } : {};
  const authorize = async () => {
    await access.validatePrincipal(principal);
    await access.authorizeSurface(principal, "BO", scope);
    await access.authorize(principal, "pinoria.avatar.directory.view", scope);
  };
  await authorize();
  if (path === "pinoria/avatars" && request.method.toUpperCase() === "POST") {
    if (!centerId) invalid("Selected Center is required");
    await access.authorize(principal,"pinoria.self.create",{centerId});
    if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) invalid("Person selection is required");
    const body=request.body as Record<string,unknown>;
    if (Object.keys(body).some(key=>!["personId","nickname"].includes(key)) || !Object.hasOwn(body,"personId") || typeof body.personId!=="string") invalid("Only Person ID and optional Nickname are accepted");
    const nickname=normalizePinoriaSelfNickname(body.nickname);
    let personId:ReturnType<typeof parseCanonicalId<"person">>;
    try{personId=parseCanonicalId<"person">(body.personId);}catch{invalid("Invalid Person ID");}
    if (!await isEligiblePersonForSelfCreate(env.DB,personId,centerId))
      throw new DomainError({code:ErrorCode.NotFound,message:"Eligible Person was not found",category:"not_found",httpStatus:404});
    // Revalidate admission before the atomic write, never after committing.
    await authorize();
    await access.authorize(principal,"pinoria.self.create",{centerId});
    const created=await new PinoriaSelfService(env.DB).createForPerson(context,personId,principal.userId,nickname);
    return {status:201,body:{data:created}};
  }

  // PAP-1846 / PAP-1714 FSG5: strict selected-Center Nickname PATCH only.
  const edit=/^pinoria\/avatars\/([0-9a-f-]{36})$/i.exec(path);
  if(edit && request.method.toUpperCase()==="PATCH") {
    if(!centerId)invalid("Selected Center is required for Avatar Edit");
    await access.authorize(principal,"pinoria.self.nickname.manage",{centerId});
    if(!request.body||typeof request.body!=="object"||Array.isArray(request.body))
      invalid("Avatar Edit requires an object");
    const body=request.body as Record<string,unknown>;
    if(Object.keys(body).length!==2||!Object.hasOwn(body,"nickname")||!Object.hasOwn(body,"expectedSelfVersion")||
      Object.keys(body).some(key=>key!=="nickname"&&key!=="expectedSelfVersion"))
      invalid("Only nickname and expectedSelfVersion may be edited");
    const version=body.expectedSelfVersion;
    if(!Number.isSafeInteger(version)||Number(version)<1)invalid("Invalid expectedSelfVersion");
    const nickname=body.nickname===null?null:normalizePinoriaSelfNickname(body.nickname);
    let id:ReturnType<typeof parseCanonicalId<"pinoria_self">>;
    try{id=parseCanonicalId<"pinoria_self">(edit[1]!);}catch{invalid("Invalid Avatar ID");}
    // Verify identity, BO surface and edit permission again at the mutation boundary.
    await authorize();
    await access.authorize(principal,"pinoria.self.nickname.manage",{centerId});
    const updated=await new PinoriaSelfService(env.DB).updateNicknameInCenter(context,id,{
      centerId,expectedSelfVersion:Number(version),nickname,actorUserId:principal.userId
    });
    return {status:200,body:{data:updated}};
  }

  if (path !== "pinoria/avatars" || request.method.toUpperCase() !== "GET") {
    throw new DomainError({ code: ErrorCode.NotFound, message: "Avatar directory operation not found", category: "not_found", httpStatus: 404 });
  }
  const input = avatarDirectoryInput(request.body);
  const page = await new PinoriaAvatarDirectoryReadService(env.DB, env.STAFF_PASSWORD_PEPPER ?? "", env.APP_ENV).page(input, principal.userId, centerId);
  await authorize();
  return { status: 200, body: { data: page } };
}

function invalid(message:string):never{
 throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});
}

// PAP-1624: strict write eligibility aligned with Directory Center subject sources.
async function isEligiblePersonForSelfCreate(db:D1Database,personId:string,centerId:string):Promise<boolean>{
 const now=new Date().toISOString();
 const sql=[
 "SELECT p.id FROM persons p WHERE p.id=? AND (",
 " EXISTS(SELECT 1 FROM person_staff_member_links l",
 " JOIN workforce_staff_members s ON s.id=l.staff_member_id",
 " JOIN access_users u ON u.staff_member_id=s.id",
 " JOIN access_role_assignments a ON a.user_id=u.id",
 " JOIN access_roles r ON r.id=a.role_id JOIN centers c ON c.id=a.scope_id",
 " WHERE l.person_id=p.id AND upper(s.status)='ACTIVE'",
 " AND u.status='active' AND a.scope_type='CENTER' AND a.scope_id=?",
 " AND a.status='active' AND r.status='active' AND c.status='active'",
 " AND a.effective_from<=? AND (a.effective_until IS NULL OR a.effective_until>?))",
 " OR EXISTS(SELECT 1 FROM person_student_profile_links l",
 " JOIN student_profiles s ON s.id=l.student_profile_id",
 " JOIN student_center_affiliations a ON a.student_profile_id=s.id",
 " JOIN centers c ON c.id=a.center_id",
 " WHERE l.person_id=p.id AND s.status='ACTIVE' AND a.center_id=? AND c.status='active'))"
 ].join(" ");
 const row=await db.prepare(sql).bind(personId,centerId,now,now,centerId).first<{id:string}>();
 return !!row;
}
