// Offline binding contract. Never resolves credentials or authorizes a release.
export function checkProfile(profile, inventory) {
  const {environment, worker, db, bucket} = profile;
  if (!["staging","production"].includes(environment) ||
      profile.APP_ENV !== environment || !worker || !db || !bucket ||
      !Array.isArray(inventory) || inventory.length !== 2) throw Error("Incomplete Core profile");
  for (const target of ["staging","production"]) {
    const row = inventory.find(x => x.environment === target);
    if (!row || !row.db || !row.bucket || row.worker !== (target === "production" ? "pino-core" : "pino-core-staging"))
      throw Error("Missing target");
    for (const key of ["worker","db","bucket"]) {
      if ((row[key] === profile[key]) !== (environment === target)) throw Error("Mixed Core bindings");
    }
  }
  return {APP_ENV:environment,worker,DB:db,BUCKET:bucket,releaseApproved:false};
}
