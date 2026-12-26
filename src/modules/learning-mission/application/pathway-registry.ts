import {validPlan,type Roadmap} from "./pathway-schema";
import {InvalidLesson,PublicationConflict} from "./lesson-registry";
type Bucket=Pick<R2Bucket,"get"|"put">;
type Published={version:number;plan:Roadmap;actor:string;at:string;path:string};
const prefix=(id:string)=>"pathways/v1/"+id+"/";
export async function current(bucket:Pick<Bucket,"get">,id:string){
 const head=await bucket.get(prefix(id)+"current.json");
 if(!head)return null;
 const value=await head.json<Published>();
 if(!validPlan(value.plan)||!Number.isSafeInteger(value.version)||value.version<1)throw new InvalidLesson();
 return {value,etag:head.etag};
}
export async function publish(bucket:Bucket,id:string,path:string,actor:string,b:Record<string,unknown>){
 const old=await current(bucket,id);
 const version=(old?.value.version??0)+1;
 if(b.expectedVersion!==version-1)throw new PublicationConflict();
 let plan=b.plan;
 if(b.rollback!==undefined){
  if(plan!==undefined||typeof b.rollback!=="number"||!Number.isSafeInteger(b.rollback)||b.rollback<1||b.rollback>=version-1)throw new InvalidLesson();
  const archived=await bucket.get(prefix(id)+b.rollback+".json");
  const prior=await archived?.json<Published>();
  if(!prior||prior.path!==path||prior.version!==b.rollback)throw new InvalidLesson();
  plan=prior.plan;
 }
 if(!validPlan(plan)||JSON.stringify(plan).length>100000)throw new InvalidLesson();
 if(old&&(old.value.path!==path||old.value.plan.specialty!==plan.specialty))throw new PublicationConflict();
 if(b.dryRun===true)return {version:version-1,valid:true};
 if(b.confirm!==id)throw new InvalidLesson();
 const value={version,path,actor,at:new Date().toISOString(),plan};
 if(old)await bucket.put(prefix(id)+old.value.version+".json",JSON.stringify(old.value),{onlyIf:{etagDoesNotMatch:"*"}});
 const result=await bucket.put(prefix(id)+"current.json",JSON.stringify(value),{onlyIf:old?{etagMatches:old.etag}:{etagDoesNotMatch:"*"}});
 if(!result)throw new PublicationConflict();
 return {version,code:plan.code,revision:plan.revision};
}
