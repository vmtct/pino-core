import {afterEach,describe,expect,it,vi} from "vitest";
import {executeBoAccessPasswordSession,executeBoAccessAsPrincipal,type BoAccessRequest} from "../src/transport/bo/bo-transport";
import {AccessService} from "../src/modules/access-control/application/access-service";
import {StaffPasswordService} from "../src/modules/access-control/application/staff-password-service";
import {PinoriaSelfSetService} from "../src/modules/pinoria/application/pinoria-self-set-service";
import type {AccessPrincipal} from "../src/modules/access-control/domain/types";
import {parseCanonicalId} from "../src/platform/ids/canonical-id";
import {DomainError} from "../src/platform/errors/domain-error";
import {ErrorCode} from "../src/platform/errors/error-codes";
import {SELF_EQUIPMENT_SLOTS,SELF_COMPOSITE_LAYER_ORDER} from "../src/modules/pinoria/domain/pinoria-self-loadout-rules";
import {describeWorldFrameSnapshot} from "../src/modules/pinoria/application/world-avatar-stable-frame";

const id=(n:number)=>"019a0000-0000-7000-8000-"+String(n).padStart(12,"0");
const principal:AccessPrincipal={userId:parseCanonicalId<"access_user">(id(1)),staffMemberId:null,externalProvider:"local_password",externalSubject:"synthetic-world-preview",email:"preview@example.invalid"};
const centerId=id(2),selfId=id(3),path="pinoria/avatars/"+selfId+"/world/preview";
const request:BoAccessRequest={method:"GET",path,resource:{centerId}};
const bytes=new Uint8Array([137,80,78,71,13,10,26,10,1]);
const sha=async()=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
type State=Awaited<ReturnType<PinoriaSelfSetService["read"]>>;
async function fixture(active=false):Promise<State>{
 const digest=await sha();
 const item=(slot:typeof SELF_EQUIPMENT_SLOTS[number],n:number)=>({itemId:id(n),slot,displayName:"Synthetic "+slot,itemRevision:1,assetKey:"synthetic-private-"+n,assetSha256:digest,assetMimeType:"image/png",positionX:0,positionY:0,scale:1,rotationDegrees:null});
 const slots={...Object.fromEntries(SELF_EQUIPMENT_SLOTS.map(s=>[s,null])),HAIR:item("HAIR",4),FACE:item("FACE",5),OUTFIT:item("OUTFIT",6)};
 return {selfId,selfVersion:3,version:2,setItemId:active?id(7):null,membershipRevision:active?1:null,members:active?[slots.HAIR,slots.FACE,slots.OUTFIT]:[],ready:true,base:{selfId,version:4,ready:true,renderStack:[...SELF_COMPOSITE_LAYER_ORDER],slots}} as unknown as State;
}
function deny(){return new DomainError({code:ErrorCode.AccessPermissionDenied,message:"Synthetic denied",category:"forbidden",httpStatus:403})}
function setup(initial:State){
 let row:{student_profile_id:string;person_id:string;self_version:number;affiliation_version:number} | null={student_profile_id:id(8),person_id:id(9),self_version:3,affiliation_version:2};
 let state=initial,permissionDenied=false,afterGet:undefined|(()=>void),badBytes=false;
 const prepare=vi.fn((sql:string)=>{expect(sql).toContain("FROM pinoria_selfs");return {bind:(s:string,c:string)=>{expect(s).toBe(selfId);expect(c).toBe(centerId);return {all:()=>Promise.resolve({results:row?[{...row}]:[]})}}}});
 const get=vi.fn(async(key:string)=>{expect(key).toBe("synthetic-private-4");const h=await sha();afterGet?.();return {size:bytes.length,httpMetadata:{contentType:"image/png"},customMetadata:{source:"PNR-ITEM/V1",contentSha256:h},arrayBuffer:()=>Promise.resolve(badBytes?new Uint8Array(bytes.length).buffer:bytes.buffer.slice(0))}});
 const env={APP_ENV:"development",DB:{prepare},MEDIA:{get},STAFF_PASSWORD_PEPPER:"synthetic-world-preview-mounted-test-fixture-only"} as unknown as Env;
 vi.spyOn(StaffPasswordService.prototype,"resolve").mockResolvedValue(principal);
 vi.spyOn(AccessService.prototype,"validatePrincipal").mockResolvedValue(principal);
 const surface=vi.spyOn(AccessService.prototype,"authorizeSurface").mockImplementation((_p,s,c)=>{expect(s).toBe("BO");return c.centerId!==centerId?Promise.reject(deny()):Promise.resolve()});
 const auth=vi.spyOn(AccessService.prototype,"authorize").mockImplementation((_p,k,c)=>{expect(c).toEqual({centerId});return permissionDenied&&k==="pinoria.world.avatar.view"?Promise.reject(deny()):Promise.resolve()});
 const read=vi.spyOn(PinoriaSelfSetService.prototype,"read").mockImplementation((s,c)=>{expect(s).toBe(selfId);expect(c).toBe(centerId);return Promise.resolve(state)});
 return {env,prepare,get,surface,auth,read,denyPermission:()=>{permissionDenied=true},unlink:()=>{row=null},moveAffiliation:()=>{if(row)row.affiliation_version++},changeState:(s:State)=>{state=s},onGet:(f:()=>void)=>{afterGet=f},corrupt:()=>{badBytes=true}};
}
afterEach(()=>vi.restoreAllMocks());
async function mediaRequest(s:State,active=false):Promise<BoAccessRequest>{
 const f=await describeWorldFrameSnapshot(s,centerId);if(!f)throw Error("INVALID_SYNTHETIC_FRAME");
 return {...request,path:path+"/media",body:{revision:f.revision,fingerprint:f.fingerprint,target:active?{kind:"setMember",index:0,slot:"HAIR",itemId:id(4)}:{kind:"slot",slot:"HAIR",itemId:id(4)}}};
}
describe("PAP-2186 mounted password-session World preview RPC",()=>{
 it("serves stable descriptor with selected-Center learner reattestation and no storage details",async()=>{
  const s=await fixture(),f=setup(s),r=await executeBoAccessPasswordSession(f.env,request,"synthetic-session");
  expect(r.status).toBe(200);const body=JSON.stringify(r.body);expect(body).not.toContain("synthetic-private");expect(body).not.toContain(await sha());
  expect(r.body).toEqual({data:await describeWorldFrameSnapshot(s,centerId)});
  expect(f.read).toHaveBeenCalledTimes(2);expect(f.get).not.toHaveBeenCalled();
  expect(f.surface).toHaveBeenCalledWith(principal,"BO",{centerId});
  expect(new Set(f.auth.mock.calls.map(x=>x[1]))).toEqual(new Set(["pinoria.avatar.directory.view","pinoria.self.loadout.view","pinoria.world.avatar.view"]));
  expect(f.prepare.mock.calls.length).toBeGreaterThan(2);
 });
 it("accepts structured GET RPC body for slot and active Set; returns only verified private bytes",async()=>{
  for(const active of [false,true]){
   vi.restoreAllMocks();const s=await fixture(active),f=setup(s),r=await executeBoAccessPasswordSession(f.env,await mediaRequest(s,active),"synthetic-session");
   expect(r.status).toBe(200);expect(r.body).toEqual({data:{bytesBase64:"iVBORw0KGgoB",mimeType:"image/png",byteSize:9}});
   expect(f.get).toHaveBeenCalledOnce();expect(f.read).toHaveBeenCalledTimes(2);expect(f.prepare.mock.calls.length).toBeGreaterThan(2);
  }
 });
 it("denies compatibility/Production, wrong Center, missing permission and unlinked learner before media",async()=>{
  const s=await fixture(),f=setup(s),req=await mediaRequest(s);
  expect((await executeBoAccessAsPrincipal(f.env,req,principal)).status).toBe(403);
  expect((await executeBoAccessPasswordSession({...f.env,APP_ENV:"production"},req,"synthetic-session")).status).toBe(403);
  const other=id(10),binding=req.body as {revision:Record<string,unknown>;fingerprint:string;target:unknown};
  const cross={...req,resource:{centerId:other},body:{...binding,revision:{...binding.revision,centerId:other}}};
  expect((await executeBoAccessPasswordSession(f.env,cross,"synthetic-session")).status).toBe(403);
  f.denyPermission();expect((await executeBoAccessPasswordSession(f.env,req,"synthetic-session")).status).toBe(403);
  expect(f.get).not.toHaveBeenCalled();expect(f.read).not.toHaveBeenCalled();
  vi.restoreAllMocks();const unlinked=setup(s);unlinked.unlink();
  expect((await executeBoAccessPasswordSession(unlinked.env,req,"synthetic-session")).status).toBe(403);
  expect(unlinked.get).not.toHaveBeenCalled();expect(unlinked.read).not.toHaveBeenCalled();
 });
 it("rejects stale descriptor, changed affiliation and corruption before returning bytes",async()=>{
  const s=await fixture(),req=await mediaRequest(s),f=setup(s);
  const stale=await fixture();stale.base.version++;f.changeState(stale);
  expect((await executeBoAccessPasswordSession(f.env,req,"synthetic-session")).status).toBe(404);expect(f.get).not.toHaveBeenCalled();
  vi.restoreAllMocks();const moved=setup(s);moved.onGet(moved.moveAffiliation);
  expect((await executeBoAccessPasswordSession(moved.env,req,"synthetic-session")).status).toBe(403);expect(moved.get).toHaveBeenCalledOnce();
  vi.restoreAllMocks();const changed=setup(s),newState=await fixture();newState.base.version++;changed.onGet(()=>changed.changeState(newState));
  expect((await executeBoAccessPasswordSession(changed.env,req,"synthetic-session")).status).toBe(404);expect(changed.get).toHaveBeenCalledOnce();
  vi.restoreAllMocks();const corrupt=setup(s);corrupt.corrupt();
  expect((await executeBoAccessPasswordSession(corrupt.env,req,"synthetic-session")).status).toBe(404);expect(corrupt.get).toHaveBeenCalledOnce();
 });
});
