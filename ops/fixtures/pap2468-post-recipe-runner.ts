/**
 * PAP-2468 one-step fixture recipe runner. Local rehearsal adapter first.
 * Requires a source-owned, scoped command and independent readback. Never retries
 * a recorded intent. No HTTP endpoints, credentials, grants or live deployment.
 */
export type PostIntent = Readonly<{
 runId:string; action:"SUBMIT"|"PUBLISH"; actorId:string; centerId:string; postId:string;
 expectedVersion:number; keyHash:string; fingerprint:string;
}>;
export type Observation = {kind:"ABSENT"|"CONFLICT"|"UNAVAILABLE"} | {kind:"COMMITTED"; committedVersion:number};
export type Journal = {
 claim(intent:PostIntent):Promise<"NEW"|"EXISTING"|"CONFLICT">;
 recordCommit(intent:PostIntent,committedVersion:number):Promise<void>;
};
export type StepResult = {state:"COMMITTED";version:number;dispatched:boolean} |
 {state:"WAIT_READBACK"|"CONFLICT";dispatched:boolean};
export async function advancePostStep(intent:PostIntent,journal:Journal,
 command:()=>Promise<unknown>,readback:()=>Promise<Observation>):Promise<StepResult>{
 const claim=await journal.claim(intent);
 if(claim==="CONFLICT")return {state:"CONFLICT",dispatched:false};
 const inspect=async():Promise<Observation>=>{try{return await readback();}catch{return {kind:"UNAVAILABLE"};}};
 const finish=async(o:Observation,dispatched:boolean):Promise<StepResult>=>{
  if(o.kind==="CONFLICT")return {state:"CONFLICT",dispatched};
  if(o.kind!=="COMMITTED")return {state:"WAIT_READBACK",dispatched};
  if(o.committedVersion!==intent.expectedVersion+1)return {state:"CONFLICT",dispatched};
  await journal.recordCommit(intent,o.committedVersion);
  return {state:"COMMITTED",version:o.committedVersion,dispatched};
 };
 const before=await inspect();
 if(before.kind!=="ABSENT"||claim!=="NEW")return finish(before,false);
 // Only the first successful durable claim may send. If it crashes, a later
 // caller can read back the original intent, but cannot resend or mint a key.
 try{await command();}catch{return {state:"WAIT_READBACK",dispatched:true};}
 return finish(await inspect(),true);
}
