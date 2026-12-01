import type {AccessPrincipal} from "../../modules/access-control/domain/types";
import type {BoTimekeepingEvidenceList} from "../../modules/workforce/application/bo-timekeeping-evidence-list";
import type {ManagerTimekeepingQuery} from "../../modules/workforce/application/timekeeping-manager-read-service";
import {DomainError} from "../../platform/errors/domain-error";
import {ErrorCode} from "../../platform/errors/error-codes";
import {parseCanonicalId} from "../../platform/ids/canonical-id";
import type {BoAccessRequest} from "./bo-transport";

const route="workforce/timekeeping/photo-evidence";
const keys=new Set(["workDate","startDate","endDate","staffMemberId","status","limit","offset","cursor"]);
function invalid():never{throw new DomainError({code:ErrorCode.WorkforceTimekeepingInvalidInput,message:"Invalid bounded evidence query",category:"validation",httpStatus:400});}
function integer(value:string,min:number,max:number){if(!/^(0|[1-9][0-9]{0,6})$/.test(value))invalid();const n=Number(value);if(n<min||n>max)invalid();return n;}
/** Unmounted exact list dispatcher; injected reader must enforce canonical Center and dedicated ACL. */
export async function dispatchBoTimekeepingEvidenceListCandidate(principal:AccessPrincipal,request:BoAccessRequest,reader:Pick<BoTimekeepingEvidenceList,"list">){
 const [path,raw,...rest]=request.path.split("?");
 if(path!==route)return null;
 if(request.method!=="GET")throw new DomainError({code:ErrorCode.MethodNotAllowed,message:"GET required",category:"validation",httpStatus:405});
 if(rest.length||raw===undefined||raw.length>2048||request.body!==undefined||request.idempotencyKey!==undefined||!request.resource||Object.keys(request.resource).length!==1||!request.resource.centerId)invalid();
 const q=new URLSearchParams(raw);
 for(const key of q.keys())if(!keys.has(key)||q.getAll(key).length!==1||!q.get(key))invalid();
 let input:ManagerTimekeepingQuery;
 try{input={centerId:parseCanonicalId<"center">(request.resource.centerId)};const staff=q.get("staffMemberId");if(staff)input.staffMemberId=parseCanonicalId<"staff_member">(staff);}catch{invalid();}
 const workDate=q.get("workDate"),startDate=q.get("startDate"),endDate=q.get("endDate");
 if(workDate){if(startDate||endDate)invalid();input.workDate=workDate;}else{if(!startDate||!endDate)invalid();input.startDate=startDate;input.endDate=endDate;}
 const status=q.get("status");if(status!==null){if(status!=="OPEN"&&status!=="CLOSED")invalid();input.status=status;}
 const limit=q.get("limit"),offset=q.get("offset"),cursor=q.get("cursor");
 if(limit!==null)input.limit=integer(limit,1,25);
 if(offset!==null)input.offset=integer(offset,0,1000000);
 if(cursor!==null){if(offset!==null||cursor.length>512||!/^[A-Za-z0-9_-]+$/.test(cursor))invalid();input.cursor=cursor;}
 return {status:200,body:{data:await reader.list(principal,input)}};
}
