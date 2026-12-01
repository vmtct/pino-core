/** Independent scheduled maintenance tasks; a failure never skips its sibling. */
export async function runScheduledMaintenance(
 postCleanup:()=>Promise<void>,
 photoLifecycle:()=>Promise<void>,
):Promise<void>{
 const [post,photo]=await Promise.allSettled([
  Promise.resolve().then(postCleanup),
  Promise.resolve().then(photoLifecycle),
 ]);
 if(post.status==="rejected"&&photo.status==="rejected")throw new Error("Scheduled post cleanup and photo lifecycle failed");
 if(post.status==="rejected"){
  const cause:unknown=post.reason;
  throw cause instanceof Error?cause:new Error("Scheduled post cleanup failed");
 }
 if(photo.status==="rejected"){
  const cause:unknown=photo.reason;
  throw cause instanceof Error?cause:new Error("Scheduled photo lifecycle failed");
 }
}
