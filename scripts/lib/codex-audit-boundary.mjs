const CODEX_COMMAND = String.raw`codex(?:\.exe|\.cmd)?`;
const CODEX_ACTION = String.raw`(?:exec|review|run)`;
const JS_LIKE = new Set([".mjs", ".js", ".cjs", ".ts", ".tsx"]);
const SHELL_LIKE = new Set([".ps1", ".sh", ".yml", ".yaml"]);

export function findCodexInvocationViolations(relativePath, content) {
  const path = String(relativePath ?? "").replaceAll("\\", "/");
  const source = String(content ?? "");
  const violations = [];

  if (path === "package.json") {
    let parsed;
    try { parsed = JSON.parse(source); } catch { return ["package.json is not valid JSON"]; }
    for (const [name, command] of Object.entries(parsed?.scripts ?? {})) {
      if (typeof command !== "string") continue;
      if (new RegExp(`\\b${CODEX_COMMAND}\\s+${CODEX_ACTION}\\b`, "i").test(command) || /@openai\/codex/i.test(command)) {
        violations.push(`package script '${name}' invokes Codex outside PRE-MAIN audit scope`);
      }
    }
    return violations;
  }

  const extension = path.slice(path.lastIndexOf(".")).toLowerCase();
  if (JS_LIKE.has(extension)) {
    if (/@openai\/codex/i.test(source)) violations.push("Codex npm package is outside PRE-MAIN audit scope");
    const directChild = new RegExp(String.raw`(?:spawn|spawnSync|execFile|execFileSync)\s*\(\s*["'\x60]${CODEX_COMMAND}["'\x60]`, "i");
    const shellChild = new RegExp(String.raw`(?:exec|execSync)\s*\(\s*["'\x60][^"'\x60\r\n]*\b${CODEX_COMMAND}\s+${CODEX_ACTION}\b`, "i");
    let dynamicChild = false;
    const assignment = new RegExp(String.raw`\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*["'\x60]${CODEX_COMMAND}["'\x60]`, "ig");
    for (const match of source.matchAll(assignment)) {
      const variable = match[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const childUse = new RegExp(String.raw`\b(?:spawn|spawnSync|execFile|execFileSync|exec|execSync)\s*\(\s*${variable}\b`);
      if (childUse.test(source.slice(match.index))) { dynamicChild = true; break; }
    }
    if (directChild.test(source) || shellChild.test(source) || dynamicChild) {
      violations.push("Codex child-process execution is outside PRE-MAIN audit scope");
    }
    return violations;
  }

  if (SHELL_LIKE.has(extension)) {
    const directShell = new RegExp(String.raw`(?:^|[;&|]\s*|\brun:\s*|^-\s*)&?\s*${CODEX_COMMAND}\s+${CODEX_ACTION}\b`, "im");
    const startProcess = new RegExp(String.raw`\bStart-Process\s+(?:-FilePath\s+)?["']?${CODEX_COMMAND}["']?(?:\s|$)`, "i");
    if (directShell.test(source) || startProcess.test(source)) violations.push("Codex shell execution is outside PRE-MAIN audit scope");
    if (/@openai\/codex/i.test(source)) violations.push("Codex npm package is outside PRE-MAIN audit scope");
  }
  return violations;
}
