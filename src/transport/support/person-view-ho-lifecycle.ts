// PAP-2454: unmounted HO client lifecycle. Browser wiring is a separate admission.
import {createHoHandoff} from "./person-view-browser-handoff";
import {parsePersonViewSelection,type PersonViewSelection} from "../../modules/access-control/application/person-view-eligibility";
type Surface=PersonViewSelection["surface"];
type Incoming=Readonly<{origin:string;source:object|null;data:unknown}>;
type Issued=Parameters<ReturnType<typeof createHoHandoff>["deliver"]>[0];
type Ports=Readonly<{
  origin:string;
  openOwnedBlank:()=>object|null;
  navigateOwned:(window:object,url:string)=>void;
  closeOwned:(window:object)=>void;
  listen:(callback:(event:Incoming)=>void)=>()=>void;
  send:(source:object,message:Readonly<Record<string,unknown>>,origin:string)=>void;
  schedule:(callback:()=>void,ms:number)=>()=>void;
  fetch:(url:string,init:RequestInit)=>Promise<Response>;
}>;
type Result="HANDOFF_SENT"|"DENIED"|"CANCELLED";
type Input=Readonly<{selection:unknown;password:string;reason:string}>;
function origin(value:string){
  const u=new URL(value);
  if(u.protocol!=="https:"||u.origin!==value)throw new Error("Invalid origin");
  return value;
}
export function beginHoLifecycle(config:Readonly<{hoOrigin:string;targets:Readonly<Record<Surface,string>>}>,input:Input,ports:Ports,complete:(result:Result)=>void,now=()=>Date.now()){
  let selection:PersonViewSelection,ho:string,target:string;
  try{
    ho=origin(config.hoOrigin);
    const targets={BO:origin(config.targets.BO),TOS:origin(config.targets.TOS),PINER:origin(config.targets.PINER)};
    if(ports.origin!==ho||Object.values(targets).includes(ho)||new Set(Object.values(targets)).size!==3)throw new Error("Invalid origin boundary");
    selection=parsePersonViewSelection(input.selection);target=targets[selection.surface];
    if(typeof input.password!=="string"||!input.password||input.password.length>1024||typeof input.reason!=="string"||input.reason.trim().length<3||input.reason.trim().length>500)throw new Error("Invalid launch input");
  }catch{complete("DENIED");return ()=>{};}
  let owned:object|null=null;
  try{owned=ports.openOwnedBlank();}catch{/* popup blocked */}
  if(!owned){complete("DENIED");return ()=>{};}
  const popup=owned,abort=new AbortController();
  let done=false,ready=false,issued:Issued|null=null;
  let unlisten=()=>{},unschedule=()=>{};
  const protocol=createHoHandoff(ho,target,selection.surface,popup,ports.send,now);
  function finish(result:Result){
    if(done)return;done=true;issued=null;
    protocol.cancel();unlisten();unschedule();abort.abort();
    if(result!=="HANDOFF_SENT"){try{ports.closeOwned(popup);}catch{/* own popup only */}}
    complete(result);
  }
  function deliver(){
    if(done||!ready||!issued)return;
    try{finish(protocol.deliver(issued)?"HANDOFF_SENT":"DENIED");}
    catch{finish("DENIED");}
  }
  try{
    unlisten=ports.listen(event=>{if(!done&&protocol.ready(event)){ready=true;deliver();}});
    unschedule=ports.schedule(()=>finish("CANCELLED"),30000);
    ports.navigateOwned(popup,target+"/support/view/launch");
    const requestBody=JSON.stringify({selection,password:input.password,reason:input.reason});
    void (async()=>{
      try{
        const response=await ports.fetch(ho+"/support/persons/"+selection.personId+"/issue",{
          method:"POST",credentials:"same-origin",mode:"same-origin",redirect:"error",cache:"no-store",
          referrerPolicy:"no-referrer",headers:{"content-type":"application/json","x-pino-person-view":"1"},
          body:requestBody,signal:abort.signal,
        });
        if(done)return;
        if(response.status!==200||response.redirected){finish("DENIED");return;}
        const result:unknown=await response.json();
        if(done)return;
        if(!result||typeof result!=="object"||Array.isArray(result)||Object.keys(result).join(",")!=="data"){finish("DENIED");return;}
        const raw=(result as {data:unknown}).data;
        if(!raw||typeof raw!=="object"||Array.isArray(raw)){finish("DENIED");return;}
        // The one-use protocol validates the complete exact issued DTO before sending.
        issued=raw as Issued;deliver();
      }catch{finish("DENIED");}
    })();
  }catch{finish("DENIED");}
  return ()=>finish("CANCELLED");
}
