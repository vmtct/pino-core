import fs from "node:fs";
import { pathToFileURL } from "node:url";

const CENTER = Object.freeze({
  key: "can-tho",
  displayName: "Cần Thơ",
  timeZone: "Asia/Ho_Chi_Minh",
  status: "active",
});
const THN = Object.freeze({ key: "thn", displayName: "THN", timeZone: "Asia/Ho_Chi_Minh", status: "active" });
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export class StagingInitialCenterResultError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "StagingInitialCenterResultError";
    this.code = code;
  }
}

export function validateStagingInitialCenterBootstrapOutput(rawOutput, expected) {
  const reject = (code, message) => { throw new StagingInitialCenterResultError(code, message); };
  const coreSha = String(expected?.coreSha ?? "").trim().toLowerCase();
  const founderIssueNumber = Number(expected?.founderIssueNumber);
  const operation = expected?.operation ?? "INITIAL";
  if (operation !== "INITIAL" && operation !== "THN") reject("EXPECTED_OPERATION_INVALID", "Unknown fixed bootstrap operation");
  const meaning = operation === "THN" ? THN : CENTER;
  const oldId = String(expected?.expectedCurrentCenterId ?? "").trim().toLowerCase();
  if (operation === "THN" && !UUID_V7.test(oldId)) reject("EXPECTED_CURRENT_CENTER_ID_INVALID", "Expected original Center UUID is invalid");
  if (!/^[0-9a-f]{40}$/.test(coreSha)) reject("EXPECTED_CORE_SHA_INVALID", "Expected Core SHA is invalid");
  if (!Number.isSafeInteger(founderIssueNumber) || founderIssueNumber <= 0) reject("EXPECTED_ISSUE_INVALID", "Expected Founder issue number is invalid");

  const lines = String(rawOutput ?? "").split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) reject("RESULT_MISSING", "Operator produced no result evidence");
  let value;
  try { value = JSON.parse(lines.at(-1)); } catch { reject("RESULT_JSON_INVALID", "Final non-empty operator line is not valid JSON"); }
  if (!value || typeof value !== "object") reject("RESULT_INVALID", "Operator result is not an object");
  if (value.status !== "PASS") reject("RESULT_STATUS_INVALID", "Operator result is not PASS");
  if (!new Set(["CREATED", "REPLAYED", "EXISTING"]).has(value.transition)) reject("RESULT_TRANSITION_INVALID", "Operator transition is invalid");
  if (!UUID_V7.test(String(value.centerId ?? ""))) reject("RESULT_CENTER_ID_INVALID", "Operator Center id is invalid");
  if (value.centerKey !== meaning.key || value.displayName !== meaning.displayName || value.timeZone !== meaning.timeZone || value.centerStatus !== meaning.status) {
    reject("RESULT_CENTER_MEANING_INVALID", "Operator result does not match canonical Center meaning");
  }
  if (operation === "THN" && (value.expectedCurrentCenterId !== oldId || value.centerId === oldId)) reject("RESULT_BASELINE_MISMATCH", "THN result is not bound to the original Center identity");
  if (String(value.coreSha ?? "").toLowerCase() !== coreSha) reject("RESULT_CORE_SHA_MISMATCH", "Operator result Core SHA does not match authorization");
  if (Number(value.founderIssueNumber) !== founderIssueNumber) reject("RESULT_ISSUE_MISMATCH", "Operator result Founder issue does not match authorization");
  const receiptHash = value.idempotencyKeyHash;
  if (value.transition === "EXISTING") {
    if (receiptHash !== null) reject("RESULT_EXISTING_RECEIPT_INVALID", "Existing Center result must not claim a new receipt");
  } else if (!/^[0-9a-f]{64}$/.test(String(receiptHash ?? ""))) {
    reject("RESULT_RECEIPT_INVALID", "Created/replayed result must carry a receipt hash");
  }
  return value;
}

function parseArgs(values) {
  const parsed = {};
  for (let i = 0; i < values.length; i += 1) {
    if (values[i] === "--core-sha") parsed.coreSha = values[++i];
    else if (values[i] === "--issue") parsed.founderIssueNumber = Number(values[++i]);
    else if (values[i] === "--operation") parsed.operation = values[++i];
    else if (values[i] === "--expected-current-center-id") parsed.expectedCurrentCenterId = values[++i];
    else throw new StagingInitialCenterResultError("ARGUMENT_INVALID", `Unknown argument ${values[i]}`);
  }
  return parsed;
}

async function main() {
  const raw = fs.readFileSync(0, "utf8");
  const result = validateStagingInitialCenterBootstrapOutput(raw, parseArgs(process.argv.slice(2)));
  process.stdout.write(`${JSON.stringify(result)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    const code = error instanceof StagingInitialCenterResultError ? error.code : "RESULT_GATE_FAILED";
    process.stderr.write(`STAGING_INITIAL_CENTER_BOOTSTRAP_RESULT_REJECTED:${code}\n`);
    process.exitCode = 1;
  });
}
