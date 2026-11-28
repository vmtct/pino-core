import {describe,it,expect,vi} from "vitest";
import type {RequestContext} from "../src/app/request-context";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import type {AccessService} from "../src/modules/access-control/application/access-service";
import type {EditorialCommandService} from "../src/modules/piner-post/application/post-editorial-command-service";
import {HoEditorialAuthority} from "../src/modules/piner-post/application/ho-editorial-authority";
import {HoEditorialCommandBoundary} from "../src/transport/ho/post-editorial-command-boundary";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
const id=(n:number)=>"018f0000-0000-7000-8000-"+String(n).padStart(12,"0");
const principal:AccessPrincipal={userId:parseCanonicalId<"access_user">(id(1)),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic-founder",email:"founder@example.invalid"};
const ctx:RequestContext={requestId:parseCanonicalId<"request">(id(2)),environment:"staging",actor:{actorType:"user",actorId:principal.userId,subject:principal.externalSubject}};
const base={postId:id(3),centerId:id(4),expectedVersion:8,idempotencyKey:"synthetic-key-123"};
function fixture(){
 const founder=vi.fn<AccessService["authorizeFounderHo"]>().mockResolvedValue(undefined);
 const authorize=vi.fn<AccessService["authorize"]>().mockResolvedValue(undefined);
 const execute=vi.fn<EditorialCommandService["execute"]>().mockResolvedValue({postId:base.postId,centerId:base.centerId,action:"HIDE",committedVersion:9,submittedVersion:7,replayed:false});
 return {boundary:new HoEditorialCommandBoundary(new HoEditorialAuthority({authorizeFounderHo:founder,authorize}),{execute}),founder,authorize,execute};
}
describe("PAP-2400 strict unmounted HO command boundary",()=>{
 it("forwards only valid exact action payloads and the same server authority",async()=>{const h=fixture();for(const payload of [{...base,action:"HIDE"},{...base,action:"RETURN",returnReason:"reason"},{...base,action:"PUBLISH",caption:"Review",attachmentIds:[id(5)]},{...base,action:"REPUBLISH",caption:"Review",attachmentIds:[id(5)]}]){await h.boundary.execute(ctx,principal,"HO",payload);expect(h.execute).toHaveBeenLastCalledWith(ctx,principal,"HO",payload);}expect(h.founder).toHaveBeenCalledTimes(4);});
 it("rejects client-supplied authority, storage and extra fields",async()=>{const h=fixture();for(const extra of [{actorId:id(1)},{surface:"HO"},{permission:"manage"},{objectKey:"piner/posts/test"},{caption:"unexpected"}])await expect(h.boundary.execute(ctx,principal,"HO",{...base,action:"HIDE",...extra})).rejects.toThrow("Invalid Editorial command payload");expect(h.execute).not.toHaveBeenCalled();});
 it("rejects missing or invalid action-specific data and revisions",async()=>{const h=fixture();for(const bad of [{...base,action:"PUBLISH",caption:"",attachmentIds:[id(5)]},{...base,action:"REPUBLISH",caption:"ok",attachmentIds:[id(5),id(5)]},{...base,action:"RETURN"},{...base,action:"HIDE",expectedVersion:"8"},{...base,action:"SAVE"},null,[]])await expect(h.boundary.execute(ctx,principal,"HO",bad)).rejects.toThrow("Invalid Editorial command payload");expect(h.execute).not.toHaveBeenCalled();});
 it("denies unauthorized surfaces and support before delegation",async()=>{const h=fixture();await expect(h.boundary.execute(ctx,principal,"BO",{...base,action:"HIDE"})).rejects.toThrow();await expect(h.boundary.execute(ctx,{...principal,externalProvider:"support"},"HO",{...base,action:"HIDE"})).rejects.toThrow();expect(h.founder).not.toHaveBeenCalled();expect(h.execute).not.toHaveBeenCalled();});
 it("denies revoked manage permission without command invocation",async()=>{const h=fixture();h.authorize.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("revoked"));await expect(h.boundary.execute(ctx,principal,"HO",{...base,action:"HIDE"})).rejects.toThrow("revoked");expect(h.execute).not.toHaveBeenCalled();});
});