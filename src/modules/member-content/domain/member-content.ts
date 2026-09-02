import {DomainError} from "../../../platform/errors/domain-error";
import {ErrorCode} from "../../../platform/errors/error-codes";
import type {CanonicalId} from "../../../platform/ids/canonical-id";
import type {PolicyDefinition,ResolvedPolicy} from "../../policy-center/domain/policy";
import type {PianoRepertoireClass,PianoRepertoireItem,PianoRepertoireItemId} from "../../catalog/domain/piano-catalog";
import type {StudentProfileId} from "../../identity/domain/student-profile";

export const MEMBER_CONTENT_CAPABILITIES=["VIEW_LIBRARY_CARD","OPEN_VIEWER","PAGE_1","LATER_PAGES","RIGHT_HAND_GUIDANCE","LEFT_HAND_GUIDANCE"] as const;
export type MemberContentCapability=typeof MEMBER_CONTENT_CAPABILITIES[number];
export type PolicyCapabilityDecision="ALLOW"|"LOCK"|"HIDE";
export type CapabilityDecision="ALLOWED"|"LOCKED"|"HIDDEN";
export type MemberContentAccessState="FULL"|"BASELINE"|"PARTIAL_PREVIEW"|"LOCKED_DISCOVERABLE"|"HIDDEN";
export type MemberContentRecommendedAction="UPGRADE_PREMIUM"|"ADD_SPECIALTY"|"RENEW_SUBSCRIPTION"|"NONE";
export type MemberContentAuthorityReason="NO_HOUSE_MEMBERSHIP"|"CATALOG_NOT_MEMBER_VISIBLE"|"HOUSE_BASELINE"|"ACTIVE_PATH_SUBSCRIPTION"|"PREMIUM_ACCESS_GRANT"|"REPERTOIRE_ACCESS_GRANT"|"SPECIALTY_ENTITLEMENT"|"TARGETED_PREVIEW"|"LOCKED_PREMIUM"|"LOCKED_SPECIALTY";
export type CapabilityRule=Record<MemberContentCapability,PolicyCapabilityDecision>;
export interface PianoPracticeAccessPolicy{freeBaseline:Record<PianoRepertoireClass,CapabilityRule>;targetedPreview:CapabilityRule}
export const PIANO_PRACTICE_ACCESS_POLICY:PolicyDefinition<PianoPracticeAccessPolicy>={domain:"piano",key:"practice_access.v1",validate(value:unknown){if(!record(value)||!exactKeys(value,["freeBaseline","targetedPreview"])||!record(value.freeBaseline)||!exactKeys(value.freeBaseline,["KHOI_HANH","HANH_TRINH","CHUYEN_DE"]))invalidPolicy();return{freeBaseline:{KHOI_HANH:rule(value.freeBaseline.KHOI_HANH),HANH_TRINH:rule(value.freeBaseline.HANH_TRINH),CHUYEN_DE:rule(value.freeBaseline.CHUYEN_DE)},targetedPreview:rule(value.targetedPreview)};}};
export interface PianoContentAccessDecision{studentProfileId:StudentProfileId;pianoRepertoireItemId:PianoRepertoireItemId;state:MemberContentAccessState;capabilities:Record<MemberContentCapability,CapabilityDecision>;recommendedAction:MemberContentRecommendedAction;policy:{streamId:CanonicalId<"policy_stream">;versionId:CanonicalId<"policy_version">;version:number}|null;authorityReasons:MemberContentAuthorityReason[]}
export type PianoLibraryRole="LEARNED_OR_COMPLETED"|"CURRENTLY_LEARNING"|"TARGETED_PREVIEW"|"EXPLICIT_ACCESS_GRANT";
export interface PianoMemberLibraryItem{repertoireItem:PianoRepertoireItem;roles:PianoLibraryRole[];access:PianoContentAccessDecision}
export interface PianoMemberLibrary{studentProfileId:StudentProfileId;pathProgramId:CanonicalId<"path_program">;items:PianoMemberLibraryItem[];targetedPreview:PianoRepertoireItemId|null}
export type ResolvedPianoPracticePolicy=ResolvedPolicy<PianoPracticeAccessPolicy>;
export type PremiumAccessGrantId=CanonicalId<"premium_access_grant">;
export type PreviewAssignmentId=CanonicalId<"member_content_preview_assignment">;
export type PianoRepertoireAccessGrantId=CanonicalId<"piano_repertoire_access_grant">;
export interface PremiumAccessGrant{id:PremiumAccessGrantId;studentProfileId:StudentProfileId;scope:"HOUSE"|"PATH";pathProgramId:CanonicalId<"path_program">|null;validFrom:string;validUntilExclusive:string;sourceType:"POLICY"|"CAMPAIGN"|"ADMIN";sourceReference:string|null;policyVersionId:CanonicalId<"policy_version">|null;grantedByUserId:CanonicalId<"access_user">|null;grantedAt:string;revokedAt:string|null;revokedByUserId:CanonicalId<"access_user">|null;revokeReason:string|null;createdAt:string}
export interface PianoRepertoireAccessGrant{id:PianoRepertoireAccessGrantId;studentProfileId:StudentProfileId;pianoRepertoireItemId:PianoRepertoireItemId;validFrom:string;validUntilExclusive:string|null;grantedByUserId:CanonicalId<"access_user">;grantReason:string;grantedAt:string;revokedAt:string|null;revokedByUserId:CanonicalId<"access_user">|null;revokeReason:string|null;createdAt:string}
export interface PreviewAssignment{id:PreviewAssignmentId;studentProfileId:StudentProfileId;pathProgramId:CanonicalId<"path_program">;pianoRepertoireItemId:PianoRepertoireItemId;selectionSource:"STAFF"|"SYSTEM"|"POLICY";assignedByStaffId:CanonicalId<"staff_member">|null;assignmentReason:string|null;validFrom:string;validUntilExclusive:string|null;status:"ACTIVE"|"CONVERTED"|"REPLACED"|"EXPIRED";convertedAt:string|null;replacedAt:string|null;expiredAt:string|null;createdAt:string}
function rule(value:unknown):CapabilityRule{if(!record(value)||!exactKeys(value,[...MEMBER_CONTENT_CAPABILITIES]))invalidPolicy();const result={} as CapabilityRule;for(const capability of MEMBER_CONTENT_CAPABILITIES){const decision=value[capability];if(decision!=="ALLOW"&&decision!=="LOCK"&&decision!=="HIDE")invalidPolicy();result[capability]=decision;}return result;}
function record(value:unknown):value is Record<string,unknown>{return typeof value==="object"&&value!==null&&!Array.isArray(value);}
function exactKeys(value:Record<string,unknown>,keys:string[]){const actual=Object.keys(value).sort(),expected=[...keys].sort();return actual.length===expected.length&&actual.every((key,index)=>key===expected[index]);}
function invalidPolicy():never{throw new DomainError({code:ErrorCode.PolicyInvalidPayload,message:"Piano practice access policy must contain the exact bounded capability matrices",category:"validation",httpStatus:400});}
