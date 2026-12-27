import type {RequestContext} from "../../app/request-context";
import {CompanionV2} from "../../modules/pinoria/application/companion-v2";

export async function companionRoute(db:D1Database,context:RequestContext,method:string,path:string,body:Record<string,unknown>){
  const service=new CompanionV2(db,context);
  switch(method+" "+path){
    case "GET pinoria/companions/v2/catalog":return service.catalog();
    case "POST pinoria/companions/v2/preview":return service.sync(body,true);
    case "POST pinoria/companions/v2/drafts":return service.sync(body,false);
    case "POST pinoria/companions/v2/publish":return service.publish(body);
    case "POST pinoria/companions/v2/grants":return service.grant(body);
    case "POST pinoria/companions/v2/owned":return service.owned(body);
    case "POST pinoria/companions/v2/hatch":return service.hatch(body);
  }
}
