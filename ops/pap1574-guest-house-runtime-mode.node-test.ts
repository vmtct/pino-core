import {test} from "node:test";
import assert from "node:assert/strict";
import {guestHouseRuntimeMode,permitsGuestHouseEnvironment} from "../src/modules/pinoria/application/guest-house-visit-runtime-mode";
void test("Guest runtime defaults off in Staging, only trusted explicit provider mode admits; Production always denied",()=>{
 assert.equal(guestHouseRuntimeMode({APP_ENV:"development"}),"DEVELOPMENT");
 assert.equal(guestHouseRuntimeMode({APP_ENV:"development",GUEST_HOUSE_VISIT_MODE:"GUEST_V1"}),"DEVELOPMENT");
 assert.equal(guestHouseRuntimeMode({APP_ENV:"development",GUEST_HOUSE_VISIT_MODE:"HOLD"}),"HOLD");
 assert.equal(guestHouseRuntimeMode({APP_ENV:"staging",GUEST_HOUSE_VISIT_MODE:"GUEST_V1"}),"STAGING");
 for(const env of [{},{APP_ENV:"staging"},{APP_ENV:"staging",GUEST_HOUSE_VISIT_MODE:""},{APP_ENV:"staging",GUEST_HOUSE_VISIT_MODE:true},{APP_ENV:"staging",GUEST_HOUSE_VISIT_MODE:"HOLD"},{APP_ENV:"staging",GUEST_HOUSE_VISIT_MODE:"GUEST_V1 "},{APP_ENV:"production",GUEST_HOUSE_VISIT_MODE:"GUEST_V1"},{APP_ENV:"production"}])assert.equal(guestHouseRuntimeMode(env),"HOLD");
 assert.equal(permitsGuestHouseEnvironment("development"),true);
 assert.equal(permitsGuestHouseEnvironment("staging"),false);
 assert.equal(permitsGuestHouseEnvironment("staging","STAGING"),true);
 assert.equal(permitsGuestHouseEnvironment("development","STAGING"),false);
 for(const mode of ["DEVELOPMENT","STAGING","HOLD"] as const)assert.equal(permitsGuestHouseEnvironment("production",mode),false);
});
