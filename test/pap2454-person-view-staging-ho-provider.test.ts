import {describe,it,expect,vi} from "vitest";
import {createRequestContext} from "../src/app/request-context";
import {createCanonicalId} from "../src/platform/ids/canonical-id";
import {createStagingPersonViewHoProvider as compose} from "../src/transport/support/person-view-staging-ho-provider";
import {parseStagingPersonViewOrigins} from "../src/transport/support/person-view-staging-origins";
const origins={BO:"https://synthetic-bo-support.staging.pinohouse.art",TOS:"https://synthetic-tos-support.staging.pinohouse.art",PINER:"https://synthetic-piner-support.staging.pinohouse.art"};
const config={enabled:true,origins};
const ho="https://ho.staging.pinohouse.art",personId=createCanonicalId<"person">(),actorId=createCanonicalId<"staff_member">();
const path="/support/persons/"+personId+"/issue";
const body={selection:{personId,actorId,actorKind:"STAFF",surface:"TOS",centerId:null},password:"synthetic-only",reason:"Synthetic local denial"};
function fixture(){
  const prepare=vi.fn(),resolver=vi.fn().mockResolvedValue(null);
  return {prepare,resolver,env:{APP_ENV:"staging",DB:{prepare} as unknown as D1Database,STAFF_PASSWORD_PEPPER:"synthetic-test-only-".repeat(3)}};
}
function request(url=ho+path,site="same-origin"){
  return new Request(url,{method:"POST",headers:{origin:ho,"sec-fetch-site":site,"x-pino-person-view":"1","content-type":"application/json"},body:JSON.stringify(body)});
}
describe("unmounted Staging HO provider composition",()=>{
  it("shares exact immutable isolated topology validation with target composition",()=>{
    const result=parseStagingPersonViewOrigins(origins);
    expect(result).toEqual(origins);expect(Object.isFrozen(result)).toBe(true);
    for(const value of [null,[],{}, {...origins,extra:"ignored"},{...origins,BO:origins.TOS},{...origins,BO:ho},{...origins,TOS:origins.TOS+":8443"},{...origins,PINER:12}]){
      expect(parseStagingPersonViewOrigins(value)).toBeNull();
    }
  });
  it("denies missing server dependencies and disabled or non-Staging config",()=>{
    const {env,resolver,prepare}=fixture();
    expect(compose(env)).toBeNull();
    expect(compose(env,config)).toBeNull();
    expect(compose(env,{...config,enabled:false},resolver)).toBeNull();
    expect(compose({...env,APP_ENV:"production"},config,resolver)).toBeNull();
    expect(compose({...env,STAFF_PASSWORD_PEPPER:"short"},config,resolver)).toBeNull();
    expect(resolver).not.toHaveBeenCalled();expect(prepare).not.toHaveBeenCalled();
  });
  it("rejects wrong environment, origin and CSRF before invoking trusted resolver",async()=>{
    const {env,resolver,prepare}=fixture(),handle=compose(env,config,resolver);
    if(!handle)throw new Error("Synthetic HO config did not compose");
    expect((await handle(request(),createRequestContext("production"))).status).toBe(403);
    expect((await handle(request(origins.BO+path),createRequestContext("staging"))).status).toBe(403);
    expect((await handle(request(ho+path,"cross-site"),createRequestContext("staging"))).status).toBe(403);
    expect(resolver).not.toHaveBeenCalled();expect(prepare).not.toHaveBeenCalled();
  });
  it("does not issue or touch storage when existing HO resolver has no session",async()=>{
    const {env,resolver,prepare}=fixture(),handle=compose(env,config,resolver);
    if(!handle)throw new Error("Synthetic HO config did not compose");
    const response=await handle(request(),createRequestContext("staging"));
    expect(response.status).toBe(403);expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(resolver).toHaveBeenCalledTimes(1);expect(prepare).not.toHaveBeenCalled();
  });
});
