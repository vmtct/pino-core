import {describe,it,expect,vi} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {createStagingPersonViewTargetProvider as compose} from "../src/transport/support/person-view-staging-target-provider";
const origins={BO:"https://synthetic-bo-support.staging.pinohouse.art",TOS:"https://synthetic-tos-support.staging.pinohouse.art",PINER:"https://synthetic-piner-support.staging.pinohouse.art"};
const config={enabled:true,surface:"TOS" as const,origins};
function fixture(){
  const prepare=vi.fn();
  const env={APP_ENV:"staging",DB:{prepare} as unknown as D1Database};
  return {prepare,env};
}
describe("unmounted Staging target provider dependency composition",()=>{
  it("does not compose without explicit isolated Staging config",()=>{
    const {env,prepare}=fixture();
    expect(compose(env)).toBeNull();
    expect(compose(env,{...config,enabled:false})).toBeNull();
    expect(compose({...env,APP_ENV:"production"},config)).toBeNull();
    expect(compose({...env,APP_ENV:"development"},config)).toBeNull();
    for(const origin of ["https://tos.staging.pinohouse.art","https://ho.staging.pinohouse.art","https://app.staging.pinohouse.art","https://tos.pinohouse.art","http://synthetic-tos-support.staging.pinohouse.art",origins.BO,origins.TOS+"/",origins.TOS+":8443",origins.TOS+":443","not a URL"]){
      expect(compose(env,{...config,origins:{...origins,TOS:origin}})).toBeNull();
    }
    expect(prepare).not.toHaveBeenCalled();
  });
  it("requires the canonical Staging protected media dependency for PINER",()=>{
    const {env,prepare}=fixture(),piner={...config,surface:"PINER" as const};
    expect(compose(env,piner)).toBeNull();
    expect(compose({...env,MEMBER_MEDIA:{} as R2Bucket,MEMBER_MEDIA_BUCKET_IDENTITY:"not-staging"},piner)).toBeNull();
    expect(prepare).not.toHaveBeenCalled();
  });
  it("composes the configured Piner dependency without allowing anonymous reads",async()=>{
    const {env,prepare}=fixture(),piner={...config,surface:"PINER" as const};
    const handle=compose({...env,MEMBER_MEDIA:{} as R2Bucket,MEMBER_MEDIA_BUCKET_IDENTITY:"pino-member-media-staging"},piner);
    if(!handle)throw new Error("Synthetic Piner configuration did not compose");
    const result=await handle(new Request(origins.PINER+"/support/view/portfolio?kind=list&limit=1",{headers:{"sec-fetch-site":"same-origin"}}),createRequestContext("staging"));
    expect(result.status).toBe(403);
    expect(prepare).not.toHaveBeenCalled();
  });
  it("composes real target dependencies without admitting an anonymous or wrong-context read",async()=>{
    const {env,prepare}=fixture(),handle=compose(env,config);
    if(!handle)throw new Error("Synthetic configuration did not compose");
    const request=(url:string)=>new Request(url,{headers:{"sec-fetch-site":"same-origin"}});
    for(const url of [origins.TOS+"/support/view/profile",origins.BO+"/support/view/profile","https://tos.staging.pinohouse.art/support/view/profile"]){
      const result=await handle(request(url),createRequestContext("staging"));
      expect(result.status).toBe(403);
      expect(result.headers.get("cache-control")).toContain("no-store");
    }
    expect((await handle(request(origins.TOS+"/support/view/profile"),createRequestContext("development"))).status).toBe(403);
    expect(prepare).not.toHaveBeenCalled();
  });
});
