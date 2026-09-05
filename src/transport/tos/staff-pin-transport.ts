import {createRequestContext} from "../../app/request-context";
import {AccessService} from "../../modules/access-control/application/access-service";
import {StaffPasswordService} from "../../modules/access-control/application/staff-password-service";
import {StaffPinService} from "../../modules/access-control/application/staff-pin-service";
import type {VerifiedAccessIdentity} from "../../modules/access-control/domain/types";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";

export interface StaffPinResponse{status:number;body:unknown;requestId:string}

export async function loginStaffPin(env:Env,input:{loginIdentifier:string;pin:string}):Promise<StaffPinResponse>{return respond(env,async context=>({status:200,data:await service(env).login(context,input)}));}
export async function getStaffPinStatus(env:Env,identity:VerifiedAccessIdentity):Promise<StaffPinResponse>{return respond(env,async()=>{const access=new AccessService(env.DB),principal=await access.resolvePrincipal(identity);return{status:200,data:await service(env).status(principal)};});}
export async function rotateStaffPin(env:Env,identity:VerifiedAccessIdentity,input:{currentPin:string;pin:string}):Promise<StaffPinResponse>{return respond(env,async context=>{const access=new AccessService(env.DB),principal=await access.resolvePrincipal(identity);return{status:200,data:await service(env).rotateOwn(context,principal,input)};});}
export async function getStaffPinStatusWithPassword(env:Env,token:string):Promise<StaffPinResponse>{return respond(env,async()=>{const principal=await passwordService(env).resolve(token);return{status:200,data:await service(env).status(principal)};});}
export async function configureStaffPinWithPassword(env:Env,token:string,input:{pin:string}):Promise<StaffPinResponse>{return respond(env,async context=>{const principal=await passwordService(env).resolve(token);return{status:200,data:await service(env).configureOwn(context,principal,input)};});}
export async function rotateStaffPinWithPassword(env:Env,token:string,input:{currentPin:string;pin:string}):Promise<StaffPinResponse>{return respond(env,async context=>{const principal=await passwordService(env).resolve(token);return{status:200,data:await service(env).rotateOwn(context,principal,input)};});}
export async function logoutStaffPin(env:Env,token:string):Promise<StaffPinResponse>{return respond(env,async()=>{await service(env).revoke(token);return{status:204,data:null};});}

function service(env:Env){const pepper=env.STAFF_PIN_PEPPER;if(typeof pepper!=="string"||pepper.length<32)throw new DomainError({code:ErrorCode.AccessStaffPinConfigurationUnavailable,message:"Staff PIN authentication is unavailable",category:"infrastructure",httpStatus:503});return new StaffPinService(env.DB,pepper);}
function passwordService(env:Env){const pepper=env.STAFF_PASSWORD_PEPPER;if(typeof pepper!=="string"||pepper.length<32)throw new DomainError({code:ErrorCode.AccessStaffPasswordConfigurationUnavailable,message:"Staff password authentication is unavailable",category:"infrastructure",httpStatus:503});return new StaffPasswordService(env.DB,pepper);}
async function respond(env:Env,operation:(context:ReturnType<typeof createRequestContext>)=>Promise<{status:number;data:unknown}>):Promise<StaffPinResponse>{const context=createRequestContext(env.APP_ENV);try{const result=await operation(context);return{status:result.status,body:{data:result.data},requestId:context.requestId};}catch(error){const failure=error instanceof DomainError?error:new DomainError({code:ErrorCode.Internal,message:"Staff PIN operation failed",category:"internal",httpStatus:500,cause:error});return{status:failure.httpStatus,body:{error:{code:failure.code,message:failure.message,details:failure.details,requestId:context.requestId}},requestId:context.requestId};}}
export function staffPinService(env:Env){return service(env);}
