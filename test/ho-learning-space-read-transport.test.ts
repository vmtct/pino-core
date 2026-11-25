import {env} from "cloudflare:test";
import {describe,it,expect,vi} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {dispatchHoLearningSpaceRead} from "../src/transport/ho/learning-space-read-transport";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";
const id=createCanonicalId<"access_user">(),principal:AccessPrincipal={userId:id,staffMemberId:null,email:"qa@pino.invalid",externalProvider:"local_password",externalSubject:"local-password:"+id};
const context=createRequestContext("staging"),root="ho/learning-spaces";
const denied=()=>new DomainError({code:ErrorCode.AccessPermissionDenied,message:"denied",category:"forbidden",httpStatus:403});
function access(){return {authorizeSurfaceEntry:vi.fn(async()=>{}),authorizeFounderHo:vi.fn(async()=>{}),authorize:vi.fn(async()=>{})};}
describe("PAP-2370 exact private HO Learning Space read admission",()=>{
 it("requires current Founder and feature permission before and after scoped directory read",async()=>{
  const a=access();
  const r=await dispatchHoLearningSpaceRead(env,context,a,principal,{method:"GET",path:root+"?q=pap2370-absent&limit=1"},true);
  expect(r).toMatchObject({status:200,body:{data:{items:[],nextAfter:null}}});
  expect(a.authorizeSurfaceEntry).toHaveBeenCalledTimes(2);
  expect(a.authorizeFounderHo).toHaveBeenCalledTimes(2);
  expect(a.authorize).toHaveBeenCalledWith(principal,"delivery.schedule.manage",{});
  expect(await dispatchHoLearningSpaceRead(env,context,a,principal,{method:"GET",path:"delivery/learning-spaces"},true)).toBeNull();
 });
 it("denies non-password/non-staging/absent permission and late revocation",async()=>{
  const a=access(),req={method:"GET",path:root};
  await expect(dispatchHoLearningSpaceRead(env,context,a,principal,req,false)).rejects.toMatchObject({httpStatus:404});
  await expect(dispatchHoLearningSpaceRead(env,createRequestContext("production"),a,principal,req,true)).rejects.toMatchObject({httpStatus:404});
  await expect(dispatchHoLearningSpaceRead(env,context,a,{...principal,externalProvider:"support"},req,true)).rejects.toMatchObject({httpStatus:404});
  expect(a.authorizeFounderHo).not.toHaveBeenCalled();
  a.authorizeFounderHo.mockRejectedValueOnce(denied());
  await expect(dispatchHoLearningSpaceRead(env,context,a,principal,req,true)).rejects.toMatchObject({httpStatus:403});
  expect(a.authorize).not.toHaveBeenCalled();
  a.authorize.mockRejectedValueOnce(denied());
  await expect(dispatchHoLearningSpaceRead(env,context,a,principal,req,true)).rejects.toMatchObject({httpStatus:403});
  a.authorizeFounderHo.mockResolvedValueOnce(undefined).mockRejectedValueOnce(denied());
  await expect(dispatchHoLearningSpaceRead(env,context,a,principal,req,true)).rejects.toMatchObject({httpStatus:403});
 });
 it("rejects invalid query, duplicate keys, paths, writes and caller-supplied resource",async()=>{
  const a=access(),space=createCanonicalId<"learning_space">();
  for(const path of [root+"?limit=0",root+"?limit=1&limit=2",root+"?centerId=global",root+"/bad",root+"/"+space+"/other",root+"/"+space+"?q=x",root+"/"+space+"/history?q=x",root+"/../learning-spaces"])await expect(dispatchHoLearningSpaceRead(env,context,a,principal,{method:"GET",path},true)).rejects.toMatchObject({httpStatus:400});
  await expect(dispatchHoLearningSpaceRead(env,context,a,principal,{method:"POST",path:root},true)).rejects.toMatchObject({httpStatus:405});
  await expect(dispatchHoLearningSpaceRead(env,context,a,principal,{method:"GET",path:root,resource:{centerId:space}},true)).rejects.toMatchObject({httpStatus:400});
  for(const suffix of ["","/classes","/history"])await expect(dispatchHoLearningSpaceRead(env,context,a,principal,{method:"GET",path:root+"/"+space+suffix},true)).rejects.toMatchObject({httpStatus:404});
 });
});
