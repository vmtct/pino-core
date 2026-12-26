import test from 'node:test';
import assert from "node:assert/strict";
import {checkProfile} from "./pap3048-profile.mjs";
const inventory = ["staging","production"].map((environment,i)=>({
  environment,worker:i?"pino-core":"pino-core-staging",db:"synthetic-db-"+i,bucket:"synthetic-bucket-"+i
}));
test('PAP-3048 Core rejects mixed profiles', () => {
for (const row of inventory) {
  const profile = {...row,APP_ENV:row.environment};
  assert.equal(checkProfile(profile,inventory).releaseApproved,false);
  for (const key of ["APP_ENV","db","bucket","worker"])
    assert.throws(()=>checkProfile({...profile,[key]:"other"},inventory));
  assert.throws(()=>checkProfile(profile,[row,row]));
}
});
