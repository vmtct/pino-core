// PAP-2424 / PLT-LEAD. Named private RPC only, no public router dispatch.
import { GreenfieldGuardedEntrypoint } from "../../app/greenfield-ingress-hold";
import { readSyntheticWebsiteRuntime } from "./synthetic-website-runtime";
import { executeSyntheticWebsiteService } from "./synthetic-website-service";

const headers = {"cache-control":"no-store","x-content-type-options":"nosniff"};
function rejected(status: number): Response {
  return Response.json({error:{code:"WEBSITE_INTAKE_REJECTED"}},{status,headers});
}
export class WebsiteSyntheticIntakeControlPlane extends GreenfieldGuardedEntrypoint {
  override fetch(): Promise<Response> {
    return Promise.resolve(rejected(404));
  }
  async executePrivate(request: Request, capability: string): Promise<Response> {
    const config = readSyntheticWebsiteRuntime(this.env);
    if (!config) return rejected(503);
    return executeSyntheticWebsiteService(this.env,request,capability,config);
  }
}
