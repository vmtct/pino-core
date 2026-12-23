import test from "node:test";
import assert from "node:assert/strict";
import {readDisplayAvatar} from "../src/transport/tos/tos-tv-presence-avatar";
const centerId="01999999-1111-7000-8000-000000000001";
const query={centerId,policyRef:"tvp2-house-ambient-"+centerId,actorType:"LEARNER",sourceType:"STUDENT_VISIT",selfId:"01999999-1111-7000-8000-000000000002",sourceId:"01999999-1111-7000-8000-000000000003"};
const env={APP_ENV:"staging"} as Env;
void test("display avatar rejects wrong center, malformed media and Production before reading private data", async()=>{
 await assert.rejects(readDisplayAvatar(env,query,false,()=>Promise.resolve(query.selfId)),{httpStatus:403});
 await assert.rejects(readDisplayAvatar(env,{...query,slot:"HAIR",variant:"CLOSE_EYE",fingerprint:"a".repeat(64)},true,()=>Promise.resolve(centerId)),{httpStatus:400});
 await assert.rejects(readDisplayAvatar({APP_ENV:"production"} as Env,query,false,()=>Promise.resolve(centerId)),{httpStatus:403});
 await assert.rejects(readDisplayAvatar(env,query,false,()=>Promise.reject(new Error("revoked"))),/revoked/);
});
