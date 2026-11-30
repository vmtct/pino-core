// PAP-2454: unmounted target browser lifecycle; platform wiring must provide
// the real original opener, browser origin and trusted same-origin fetch.
import {createTargetHandoff} from "./person-view-browser-handoff";
import type {PersonViewSelection} from "../../modules/access-control/application/person-view-eligibility";
type Surface=PersonViewSelection["surface"];
type Incoming=Readonly<{origin:string;source:object|null;data:unknown}>;
type Ports=Readonly<{
  href:string;
  opener:object|null;
  listen:(callback:(event:Incoming)=>void)=>()=>void;
  send:(source:object,message:Readonly<Record<string,unknown>>,origin:string)=>void;
  detachOpener:()=>boolean;
  schedule:(callback:()=>void,ms:number)=>()=>void;
  fetch:(url:string,init:RequestInit)=>Promise<Response>;
}>;
type Result="ACTIVE"|"DENIED"|"CANCELLED";
export function beginTargetLifecycle(config:Readonly<{hoOrigin:string;targetOrigin:string;surface:Surface}>,ports:Ports,complete:(result:Result)=>void,now=()=>Date.now()){
  const target=new URL(config.targetOrigin),here=new URL(ports.href),opener=ports.opener;
  if(target.protocol!=="https:"||target.origin!==config.targetOrigin||here.href!==target.origin+"/support/view/launch"||!opener){
    complete("DENIED");return ()=>{};
  }
  let done=false,consumed=false;
  let unlisten=()=>{},unschedule=()=>{};
  const abort=new AbortController();
  const protocol=createTargetHandoff(config.hoOrigin,target.origin,config.surface,opener,ports.send,now);
  function finish(result:Result){
    if(done)return;done=true;
    protocol.cancel();unlisten();unschedule();abort.abort();
    try{ports.detachOpener();}catch{/* still deny; never forward a credential */}
    complete(result);
  }
  const receive=(event:Incoming)=>{
    if(done||consumed)return;
    const token=protocol.receive(event);if(!token)return;
    consumed=true;unlisten();
    try{if(!ports.detachOpener()){finish("DENIED");return;}}
    catch{finish("DENIED");return;}
    void (async()=>{
      try{
        const response=await ports.fetch(target.origin+"/support/view/activate",{
          method:"POST",credentials:"same-origin",mode:"same-origin",redirect:"error",cache:"no-store",
          referrerPolicy:"no-referrer",headers:{"content-type":"application/json","x-pino-person-view":"1"},
          body:JSON.stringify({sessionId:token.sessionId,launch:token.launch}),signal:abort.signal,
        });
        finish(response.status===204&&!response.redirected?"ACTIVE":"DENIED");
      }catch{finish("DENIED");}
    })();
  };
  try{
    unlisten=ports.listen(receive);
    unschedule=ports.schedule(()=>finish("CANCELLED"),30000);
    if(!protocol.announce())finish("DENIED");
  }catch{finish("DENIED");}
  return ()=>finish("CANCELLED");
}
