import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function uploadedVersion(log, previous) {
  const ids = [...log.replace(/\x1b\[[0-9;]*m/g, "").matchAll(/^Current Version ID: *([0-9a-f-]+)\s*$/gmi)].map(x => x[1]);
  if (!uuid.test(previous) || ids.length !== 1 || !uuid.test(ids[0]) || ids[0] === previous) throw new Error("PAP2209 invalid or unchanged uploaded version");
  return ids[0];
}
export function deploymentState(body, previous, target, message) {
  const deployment = body?.result?.deployments?.[0];
  const versions = deployment?.versions;
  if (body?.success !== true || !Array.isArray(versions) || versions.length !== 1 || versions[0]?.percentage !== 100 || !uuid.test(versions[0]?.version_id ?? "")) throw new Error("PAP2209 ambiguous or invalid deployment");
  const active = versions[0].version_id;
  if (active === previous) return "WAIT_PREVIOUS";
  if (active !== target) throw new Error("PAP2209 foreign active version");
  const actual = deployment.annotations?.["workers/message"];
  if (actual == null || actual === "") return "WAIT_ANNOTATION";
  if (actual !== message) throw new Error("PAP2209 unexpected deployment message");
  return "TARGET";
}
export function versionState(body, target, message, tag) {
  if (body?.success !== true || body?.result?.id !== target) throw new Error("PAP2209 unexpected version metadata identity");
  const actualMessage = body.result.annotations?.["workers/message"];
  const actualTag = body.result.annotations?.["workers/tag"];
  if ((actualMessage != null && actualMessage !== "" && actualMessage !== message) || (actualTag != null && actualTag !== "" && actualTag !== tag)) throw new Error("PAP2209 unexpected version metadata");
  return actualMessage === message && actualTag === tag ? "TARGET" : "WAIT_METADATA";
}
export async function waitForTarget({readDeployments, readVersion, previous, target, message, tag, pause, report = () => {}}) {
  if (!uuid.test(previous) || !uuid.test(target) || previous === target) throw new Error("PAP2209 invalid target");
  for (let attempt = 1; attempt <= 12; attempt++) {
    const deployments = await readDeployments();
    let state = deployments == null ? "WAIT_DEPLOYMENTS" : deploymentState(deployments, previous, target, message);
    if (state === "TARGET") {
      const metadata = await readVersion();
      state = metadata == null ? "WAIT_METADATA" : versionState(metadata, target, message, tag);
      if (state === "TARGET") {
        report("PAP2209 exact target and version metadata PASS attempt=" + attempt);
        return target;
      }
    }
    report("PAP2209 " + state + " attempt=" + attempt);
    if (attempt < 12) await pause(2000);
  }
  throw new Error("PAP2209 exact target attestation timeout; stop without claiming success");
}
async function main() {
  const [file, previous, message, tag] = process.argv.slice(2);
  const account = process.env.CF_ACCOUNT_ID;
  const worker = process.env.CORE_STAGING_WORKER;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (account !== "952c3c8a236f8e4cbcf6ee10b86ad70c" || worker !== "pino-core-staging" || !token || !/^staging sha=[0-9a-f]{40} run=[0-9]+$/.test(message ?? "") || tag !== "staging-" + message.slice(12,24)) throw new Error("PAP2209 invalid staging context");
  const target = uploadedVersion(readFileSync(file,"utf8"), previous);
  const base = "https://api.cloudflare.com/client/v4/accounts/" + account + "/workers/scripts/" + worker;
  const read = async (path, metadata = false) => {
    let response;
    try { response = await fetch(base + path, {headers:{Authorization:"Bearer " + token}, signal:AbortSignal.timeout(5000)}); }
    catch (error) {
      if (error instanceof TypeError || error?.name === "TimeoutError" || error?.name === "AbortError") return null;
      throw error;
    }
    if (response.status === 429 || response.status >= 500 || (metadata && response.status === 404)) return null;
    if (!response.ok) throw new Error("PAP2209 unexpected Cloudflare read status " + response.status);
    return await response.json();
  };
  const id = await waitForTarget({readDeployments:()=>read("/deployments?per_page=5"),readVersion:()=>read("/versions/"+target,true),previous,target,message,tag,pause:ms=>new Promise(resolve=>setTimeout(resolve,ms)),report:s=>console.error(s)});
  console.log(id);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode=1; });
}
