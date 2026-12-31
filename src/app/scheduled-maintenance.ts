/** Independent scheduled maintenance tasks; a failure never skips its sibling. */
export async function runScheduledMaintenance(
 postCleanup:()=>Promise<void>,
 photoLifecycle:()=>Promise<void>,
 giftRecovery:()=>Promise<void>=()=>Promise.resolve(),
 avatarAudit:()=>Promise<void>=()=>Promise.resolve(),
):Promise<void>{
 const [post,photo,gift,avatar]=await Promise.allSettled([
  Promise.resolve().then(postCleanup),
  Promise.resolve().then(photoLifecycle),
  Promise.resolve().then(giftRecovery),
  Promise.resolve().then(avatarAudit),
 ]);
 if(avatar.status==="rejected"&&(post.status==="rejected"||photo.status==="rejected"||gift.status==="rejected"))
  throw new Error("Multiple scheduled maintenance tasks failed including Avatar readiness audit");
 if(gift.status==="rejected"&&(post.status==="rejected"||photo.status==="rejected"))throw new Error("Multiple scheduled maintenance tasks failed including Gift recovery");
 if(post.status==="rejected"&&photo.status==="rejected")throw new Error("Scheduled post cleanup and photo lifecycle failed");
 if(post.status==="rejected"){
  const cause:unknown=post.reason;
  throw cause instanceof Error?cause:new Error("Scheduled post cleanup failed");
 }
 if(photo.status==="rejected"){
  const cause:unknown=photo.reason;
  throw cause instanceof Error?cause:new Error("Scheduled photo lifecycle failed");
 }
 if(gift.status==="rejected"){
  const cause:unknown=gift.reason;
  throw cause instanceof Error?cause:new Error("Scheduled Gift recovery failed");
 }
 if(avatar.status==="rejected"){
  const cause:unknown=avatar.reason;
  throw cause instanceof Error?cause:new Error("Scheduled Avatar readiness audit failed");
 }
}
