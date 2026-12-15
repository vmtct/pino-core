import type {RequestContext} from "../../app/request-context";
import {StaffPinoriaIdentityService} from "../../app/staff-pinoria-identity-service";
import type {AccessService} from "../../modules/access-control/application/access-service";
import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import {PersonIdentityService} from "../../modules/identity/application/person-identity-service";
import {PinoriaOnboardingService} from "../../modules/pinoria/application/pinoria-onboarding-service";
import {PinoriaSelfService} from "../../modules/pinoria/application/pinoria-self-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId,type CanonicalId} from "../../platform/ids/canonical-id";
import type {BoAccessRequest} from "./bo-transport";

type Result={status:number;body:{data:unknown}};

export async function dispatchPinoriaOnboardingTransport(
  env:Env,
  context:RequestContext,
  access:AccessService,
  principal:AccessPrincipal,
  request:BoAccessRequest,
):Promise<Result|null>{
  const path=request.path.replace(/^\/+|\/+$/g,"");
  if(!path.startsWith("pinoria/onboarding"))return null;
  const method=request.method.toUpperCase(),body=objectBody(request.body),service=new PinoriaOnboardingService(env.DB);

  if(path==="pinoria/onboarding/sets"&&method==="GET"){
    await authorize(access,principal,null);
    return ok(await service.starterSets());
  }
  const set=/^pinoria\/onboarding\/sets\/([0-9a-f-]{36})$/.exec(path);
  if(set&&method==="PUT"){
    await authorize(access,principal,null);
    if(typeof body.enabled!=="boolean")invalid("enabled must be boolean");
    return ok(await service.setStarterBinding(context,{setId:id<"pinoria_ward_set">(set[1]),enabled:body.enabled,updatedByUserId:principal.userId}));
  }

  const recipient=/^pinoria\/onboarding\/(students|staff)\/([0-9a-f-]{36})(?:\/(grant))?$/.exec(path);
  if(!recipient)return null;
  const centerId=optionalCenter(body.centerId??request.resource?.centerId);
  await authorize(access,principal,centerId);
  const recipientType=recipient[1];
  if(recipientType!=="students"&&recipientType!=="staff")invalid("Onboarding recipient type is invalid");
  const targetId=recipientType==="students"
    ?id<"student_profile">(recipient[2])
    :id<"staff_member">(recipient[2]);
  if(centerId)await requireRecipientCenter(env.DB,recipientType,targetId,centerId);
  const selfId=recipientType==="students"
    ?await studentSelf(env.DB,context,targetId as CanonicalId<"student_profile">)
    :await staffSelf(env.DB,context,targetId as CanonicalId<"staff_member">);
  if(!recipient[3]&&method==="GET")return ok(await service.grantStatus(selfId));
  if(recipient[3]==="grant"&&method==="POST")return created(await service.grant(context,{pinoriaSelfId:selfId,grantedByUserId:principal.userId}));
  if(recipient[3]==="grant"&&method==="DELETE")return ok(await service.revokeGrant(context,{pinoriaSelfId:selfId,revokedByUserId:principal.userId}));
  invalid("Unsupported onboarding management method");
}

async function requireRecipientCenter(
  db:D1Database,
  kind:"students"|"staff",
  targetId:CanonicalId<"student_profile">|CanonicalId<"staff_member">,
  centerId:CanonicalId<"center">,
):Promise<void>{
  const row=kind==="students"
    ?await db.prepare(`SELECT 1 ok FROM student_profile_identity_view s
      WHERE s.id=? AND s.status='ACTIVE' AND (
        EXISTS(SELECT 1 FROM student_visits v WHERE v.student_profile_id=s.id AND v.center_id=?)
        OR EXISTS(
          SELECT 1 FROM house_memberships h
          JOIN open_studio_member_center_assignments a ON a.house_membership_id=h.id
          WHERE h.student_id=s.id AND a.center_id=?
            AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            AND (a.effective_until_exclusive IS NULL OR a.effective_until_exclusive>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        )
        OR EXISTS(
          SELECT 1 FROM subscriptions sub
          JOIN enrollments e ON e.subscription_id=sub.id
          JOIN running_classes rc ON rc.id=e.running_class_id
          WHERE sub.student_profile_id=s.id AND sub.lifecycle='ACTIVE' AND rc.center_id=? AND rc.status='ACTIVE'
            AND e.effective_from_local_date<=date('now','+7 hours')
            AND (e.effective_until_exclusive_local_date IS NULL OR e.effective_until_exclusive_local_date>date('now','+7 hours'))
        )
      ) LIMIT 1`).bind(targetId,centerId,centerId,centerId).first<{ok:number}>()
    :await db.prepare(`SELECT 1 ok FROM workforce_staff_members s
      WHERE s.id=? AND s.status='active' AND (
        EXISTS(
          SELECT 1 FROM access_users u
          JOIN access_role_assignments a ON a.user_id=u.id
          JOIN access_roles r ON r.id=a.role_id
          WHERE u.staff_member_id=s.id AND u.status='active'
            AND a.scope_type='CENTER' AND a.scope_id=? AND a.status='active'
            AND a.effective_from<=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            AND (a.effective_until IS NULL OR a.effective_until>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
            AND r.status='active'
            AND EXISTS(SELECT 1 FROM access_role_permissions rp WHERE rp.role_id=r.id)
        )
        OR EXISTS(
          SELECT 1 FROM workforce_timekeeping_sessions t
          WHERE t.staff_member_id=s.id AND t.center_id=? AND t.status='OPEN'
        )
      ) LIMIT 1`).bind(targetId,centerId,centerId).first<{ok:number}>();
  if(!row)throw new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Onboarding recipient is outside the authorized Center context",category:"forbidden",httpStatus:403});
}
async function studentSelf(db:D1Database,context:RequestContext,studentProfileId:CanonicalId<"student_profile">){
  const person=await new PersonIdentityService(db).ensureForStudent(context,studentProfileId);
  return (await new PinoriaSelfService(db).ensureForPerson(context,person.id)).id;
}
async function staffSelf(db:D1Database,context:RequestContext,staffMemberId:CanonicalId<"staff_member">){
  return (await new StaffPinoriaIdentityService(db).resolveOrCreate(context,staffMemberId)).pinoriaSelfId;
}
async function authorize(access:AccessService,principal:AccessPrincipal,centerId:CanonicalId<"center">|null){
  await access.authorizeSurface(principal,"BO",centerId?{centerId}:{});
  await access.authorize(principal,"pinoria.onboarding.manage",centerId?{centerId}:{});
}
function objectBody(value:unknown):Record<string,unknown>{if(value===undefined)return{};if(!value||typeof value!=="object"||Array.isArray(value))invalid("Request body must be an object");return value as Record<string,unknown>;}
function optionalCenter(value:unknown):CanonicalId<"center">|null{if(value===undefined||value===null||value==="")return null;if(typeof value!=="string")invalid("centerId is invalid");return id<"center">(value);}
function id<T extends string>(value:unknown):CanonicalId<T>{if(typeof value!=="string")invalid("Canonical ID is required");try{return parseCanonicalId<T>(value);}catch{invalid("Canonical ID is invalid");}}
function ok(data:unknown):Result{return{status:200,body:{data}};}
function created(data:unknown):Result{return{status:201,body:{data}};}
function invalid(message:string):never{throw new DomainError({code:ErrorCode.InvalidInput,message,category:"validation",httpStatus:400});}
