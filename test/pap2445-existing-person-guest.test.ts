import { env } from "cloudflare:test";
import { describe, it } from "vitest";
import { existingPersonGuestCases } from "./helpers/pap2445-existing-person-cases";

describe("PAP-2445 existing-Person Guest real D1",()=>{
 for(const scenario of existingPersonGuestCases)it(scenario.name,()=>scenario.run(env.DB));
});
