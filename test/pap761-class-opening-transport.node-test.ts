import {WorkforceStaffMemberAccessProofProvider} from "../src/modules/workforce/application/staff-member-access-proof-provider";
import {StaffCenterAssignmentReader} from "../src/modules/access-control/application/staff-center-assignment";
import {OccurrenceResolver} from "../src/modules/delivery/application/occurrence-resolver";
import {ClassFirstOpeningStore,type ClassOpeningDenialReason} from "../src/modules/delivery/application/class-first-opening-store";
import type {ProjectedOccurrence} from "../src/modules/delivery/domain/occurrence";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";
import {test} from "node:test";
import assert from "node:assert/strict";
import {dispatchClassOpening} from "../src/transport/workforce/class-opening-transport";
import {PERMISSION_REGISTRY} from "../src/modules/access-control/domain/permission-registry";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
const scope={centerId:createCanonicalId(),runningClassId:createCanonicalId(),localDate:"2026-11-14"};
void test("PAP-761/1991 TOS class view, confirm and append are separate self-scoped permissions",()=>{
  for(const [key,kind] of [["delivery.class_opening.view_self","read"],["delivery.class_opening.confirm_self","mutation"],["delivery.class_opening.append_self","mutation"]]){
    const definition=PERMISSION_REGISTRY.find(p=>p.key===key);
    assert.ok(definition);
    assert.equal(definition.surfaceApplicability,"TOS");
    assert.equal(definition.contextualPolicy,"SELF_STAFF_ONLY");
    assert.equal(definition.accessKind,kind);
  }
});
void test("PAP-761 class transport rejects wrong method and spoofed actor/scope before DB access",async()=>{
  const env={} as Env,access={} as AccessService,actor={} as AccessPrincipal;
  assert.equal(await dispatchClassOpening(env,access,actor,"GET","schedule",scope),null);
  await assert.rejects(dispatchClassOpening(env,access,actor,"DELETE","class-opening",scope),/Unsupported class opening/);
  for(const extra of [{staffId:"fake"},{openedAt:"fake"},{receiptId:"fake"},{assignmentId:"fake"}]){
    await assert.rejects(dispatchClassOpening(env,access,actor,"POST","class-opening",{...scope,...extra}),/Unexpected opening field/);
  }
  await assert.rejects(dispatchClassOpening(env,access,actor,"GET","class-opening",{...scope,localDate:"2026-02-30"}),/Invalid date/);
});
void test("PAP-761 denied principal never reaches occurrence or R2",async()=>{
  const env={} as Env,actor={} as AccessPrincipal;
  const access={validatePrincipal:()=>Promise.reject(new Error("DENIED"))} as unknown as AccessService;
  await assert.rejects(dispatchClassOpening(env,access,actor,"POST","class-opening",{...scope,photo:{mimeType:"image/jpeg",base64:"/9j/4A=="}}),/DENIED/);
});

void test("PAP-2156 transport only exposes typed self reason after all scope and permission gates",async t=>{
 const actor={staffMemberId:createCanonicalId()} as AccessPrincipal;
 const occurrence={...scope,status:"PROJECTED"} as unknown as ProjectedOccurrence;
 t.mock.method(WorkforceStaffMemberAccessProofProvider.prototype,"getProof",()=>Promise.resolve({active:true}));
 t.mock.method(StaffCenterAssignmentReader.prototype,"require",()=>Promise.resolve());
 let allowed=true,matched=true;
 const access={validatePrincipal:()=>Promise.resolve(actor),authorizeSurface:()=>Promise.resolve(),authorize:()=>allowed?Promise.resolve():Promise.reject(new DomainError({code:ErrorCode.AccessPermissionDenied,message:"ACL denied",category:"forbidden",httpStatus:403}))} as unknown as AccessService;
 t.mock.method(OccurrenceResolver.prototype,"resolve",()=>Promise.resolve(matched?occurrence:{...occurrence,centerId:createCanonicalId()}));
 t.mock.method(ClassFirstOpeningStore.prototype,"canPersistAdmitted",()=>Promise.resolve(false));
 let reason:ClassOpeningDenialReason|null="CLASS_OPENING_NOT_ASSIGNED",reads=0;
 t.mock.method(ClassFirstOpeningStore.prototype,"denialReason",()=>{reads++;return Promise.resolve(reason);});
 const invoke=(method:string)=>dispatchClassOpening({} as Env,access,actor,method,"class-opening",scope);
 const expect=async(method:string,expected:string|null)=>assert.rejects(invoke(method),(e:unknown)=>
   e instanceof DomainError&&e.httpStatus===403&&(e.details?.openingDenialReason??null)===expected);
 await expect("GET","CLASS_OPENING_NOT_ASSIGNED");await expect("POST","CLASS_OPENING_NOT_ASSIGNED");
 reason="CLASS_OPENING_SHIFT_COVERAGE";await expect("GET",reason);await expect("POST",reason);
 reason=null;await expect("GET",null);
 const before=reads;matched=false;await expect("GET",null);matched=true;allowed=false;await expect("POST",null);
 assert.equal(reads,before);
});
