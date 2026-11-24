import {env} from "cloudflare:test";
import {beforeAll,describe,it,expect} from "vitest";
import {createFounderRequestContext,createRequestContext} from "../src/app/request-context";
import {ensureFounderBootstrap} from "../src/modules/access-control/application/bootstrap";
import {dispatchFounderWorkshopParticipation} from "../src/transport/ho/mytime-workshop-participation-transport";
import type {FounderActorContext} from "../src/app/request-context";

let founder:FounderActorContext;
let context:ReturnType<typeof createFounderRequestContext>;

beforeAll(async()=>{
  const bootstrap=await ensureFounderBootstrap(env.DB,createRequestContext("development"),"pap2240-transport@pino.invalid");
  founder={actorType:"founder",subject:bootstrap.founderUserId};
  context=createFounderRequestContext("development",founder);
});

describe("PAP-2240 Participation transport",()=>{
  it("serves the Founder global read surface",async()=>{
    const response=await dispatchFounderWorkshopParticipation(env,{
      method:"GET",
      path:"learning/mytime-participations",
    },founder,context);
    expect(response?.status).toBe(200);
    const payload=response?.body as {data?:{participations?:unknown}};
    expect(Array.isArray(payload.data?.participations)).toBe(true);
  });

  it("rejects all Founder HO Participation writes",async()=>{
    await expect(dispatchFounderWorkshopParticipation(env,{
      method:"POST",
      path:"learning/mytime-participations",
      body:{},
    },founder,context)).rejects.toMatchObject({httpStatus:405});
  });

  it("leaves unrelated Founder routes to their existing dispatcher",async()=>{
    const response=await dispatchFounderWorkshopParticipation(env,{
      method:"GET",
      path:"learning/unrelated-resource",
    },founder,context);
    expect(response).toBeNull();
  });
});
