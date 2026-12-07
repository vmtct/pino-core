import ts from "typescript";

const JS_LIKE = new Set([".mjs", ".mts", ".js", ".jsx", ".cjs", ".cts", ".ts", ".tsx"]);
const GENERIC_SCRIPT = new Set(["", ".rb", ".php", ".pl", ".lua", ".bash", ".zsh", ".fish", ".java", ".go", ".rs", ".cs", ".fs", ".fsx", ".vb", ".vbs", ".wsf", ".scala", ".kt", ".kts", ".groovy"]);
const REVIEWER_LAUNCHER = "scripts/lib/codex-reviewer-launcher.mjs";
const REVIEWER_ENTRY = "scripts/independent-pre-main-audit.mjs";
const CHILD_EXEC_NAMES = new Set(["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync"]);

export const PROCESS_LAUNCH_POLICY = Object.freeze({
  "ops/notion-syllabus-26c-prod-reconciliation.node-test.mjs": { apis: ["execFileSync"], executables: ["$NODE"] },
  "ops/staging-cross-app-fixtures.mjs": { apis: ["execFileSync"], executables: ["$NODE"] },
  "ops/week36-off-reconciliation.node-test.mjs": { apis: ["execFileSync"], executables: ["$NODE"] },
  "scripts/control-plane.mjs": { apis: ["execFileSync"], executables: ["$NODE"] },
  "scripts/control-plane.node-test.mjs": { apis: ["execFileSync"], executables: ["$NODE"] },
  "scripts/delivery-entry.mjs": { apis: ["execFileSync"], executables: ["git"] },
  "scripts/delivery-entry.node-test.mjs": { apis: ["execFileSync", "spawnSync"], executables: ["$NODE"] },
  "scripts/feature-monitor.mjs": { apis: ["execFile"], executables: ["gh"] },
  "scripts/independent-pre-main-audit.mjs": { apis: ["execFileSync", "spawnSync"], executables: ["$NODE", "git", "gh"] },
  "scripts/lib/codex-reviewer-launcher.mjs": { apis: ["spawnSync"], executables: ["$NODE"], reviewer: true },
  "scripts/latest-pre-ga-production-reset-authority.mjs": { apis: ["spawnSync"], executables: ["gh"] },
  "scripts/pre-ga-production-local-auth-verification.node-test.mjs": { apis: ["spawnSync"], executables: ["bash"] },
  "scripts/production-authority/greenfield-bundle-preflight.mjs": { apis: ["execFileSync"], executables: ["git", "$NODE"] },
  "scripts/production-authority/greenfield-candidate-rehearsal-build.mjs": { apis: ["execFileSync"], executables: ["git"] },
  "scripts/production-authority/greenfield-protected-candidate-rehearsal.mjs": { apis: ["execFileSync"], executables: ["git"] },
  "scripts/production-authority/greenfield-cutover-wrangler-driver.mjs": { apis: ["execFileSync"], executables: ["$NODE"] },
  "scripts/production-authority/greenfield-hosted-artifact-review.mjs": { apis: ["execFileSync"], executables: ["git", "gh", "tar.exe", "unzip"] },
  "scripts/production-authority/greenfield-operator-preflight.mjs": { apis: ["execFileSync"], executables: ["git", "gh"] },
  "scripts/production-authority/greenfield-protected-admission-review.mjs": { apis: ["execFileSync"], executables: ["git", "gh"] },
  "scripts/production-authority/greenfield-protected-admission-review.node-test.mjs": { apis: ["execFileSync"], executables: ["$NODE"] },
  "scripts/production-authority/greenfield-release-artifact-review.mjs": { apis: ["execFileSync"], executables: ["tar.exe", "unzip"] },
  "scripts/production-authority/greenfield-source-preflight.mjs": { apis: ["execFileSync"], executables: ["git", "gh"] },
  "scripts/production-authority/migration-authority.mjs": { apis: ["spawnSync"], executables: ["git"] },
  "scripts/production-authority/migration-authority.node-test.mjs": { apis: ["execFileSync"], executables: ["git"] },
  "scripts/production-authority/pre-production-release-simulation.mjs": { apis: ["spawnSync"], executables: ["npx", "bash"] },
  "scripts/production-authority/release-request.node-test.mjs": { apis: ["spawnSync"], executables: ["$NODE"] },
  "scripts/production-authority/release-candidate-authority.mjs": { apis: ["spawnSync"], executables: ["git"] },
  "scripts/production-authority/release-candidate-authority.node-test.mjs": { apis: ["execFileSync"], executables: ["git"] },
  "scripts/slice-care-lib.mjs": { apis: ["execFileSync"], executables: ["gh"] },
  "scripts/slice-care.mjs": { apis: ["execFileSync"], executables: ["git"] },
  "scripts/slice-care.node-test.mjs": { apis: ["spawnSync"], executables: ["$NODE"] },
  "scripts/slices.node-test.mjs": { apis: ["spawnSync"], executables: ["$NODE"] },
  "scripts/verify-drift-protocol.mjs": { apis: ["execFileSync"], executables: ["git"] },
  "scripts/verify-pr-jira-key.node-test.mjs": { apis: ["spawnSync"], executables: ["$NODE"] },
  "tools/pino-local/pino-local.ps1": { powershell: true, purpose: "local-dev-tooling" },
});

export function findCodexInvocationViolations(relativePath, content) {
  const path = normalizePath(relativePath);
  const source = String(content ?? "");
  const violations = [];
  if (path === "package.json") violations.push(...inspectPackageJson(source));
  const extension = extensionOf(path);
  if (JS_LIKE.has(extension)) violations.push(...inspectJavaScriptAuthority(path, source));
  if (GENERIC_SCRIPT.has(extension)) violations.push(...inspectGenericScriptAuthority(path, source));
  if (extension === ".ps1") violations.push(...inspectPowerShellAuthority(path, source));
  if (extension === ".py") violations.push(...inspectPythonAuthority(path, source));
  if ([".cmd", ".bat", ".sh", ".yml", ".yaml"].includes(extension) && /@openai\/codex|(?:^|[^A-Za-z0-9_.-])codex(?:\.exe|\.cmd|\.bat)?(?:[^A-Za-z0-9_.-]|$)/im.test(source)) {
    violations.push("Codex reviewer package/executable is forbidden in wrapper/config artifacts");
  }
  if (path !== REVIEWER_LAUNCHER && !path.endsWith(".node-test.mjs") && /@openai\/codex/i.test(source)) violations.push("Codex package authority exists outside canonical reviewer launcher");
  if (JS_LIKE.has(extension) && path !== REVIEWER_ENTRY && importsReviewerLauncher(source, path)) violations.push("Canonical reviewer launcher may only be imported by PRE-MAIN entrypoint");
  if (path === REVIEWER_LAUNCHER) violations.push(...validateCanonicalReviewerLauncher(source));
  return [...new Set(violations)];
}

function importsReviewerLauncher(source, path) {
  const scriptKind = path.endsWith(".tsx") ? ts.ScriptKind.TSX : path.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, scriptKind);
  const constants = collectStaticValues(file);
  let found = false;
  const isReviewerSpecifier = (node) => /(?:^|\/)codex-reviewer-launcher\.mjs$/.test(String(evaluateStatic(node, constants) ?? ""));
  walk(file, (node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && isReviewerSpecifier(node.moduleSpecifier)) found = true;
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && isReviewerSpecifier(node.arguments[0])) found = true;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require" && isReviewerSpecifier(node.arguments[0])) found = true;
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference) && isReviewerSpecifier(node.moduleReference.expression)) found = true;
  });
  return found;
}

function inspectGenericScriptAuthority(path, source) {
  const shebang = source.startsWith("#!");
  const processCapable = /(?:^|\b)(?:system|exec|spawn|popen|shell_exec|proc_open|ProcessBuilder|Runtime\.getRuntime\(\)\.exec|exec\.Command|Command::new|System\.Diagnostics\.Process|WScript\.Shell|ProcessStartInfo)\s*\(?|@openai\/codex|(?:^|[^A-Za-z0-9_.-])codex(?:\.exe|\.cmd|\.bat)?(?:[^A-Za-z0-9_.-]|$)/im.test(source);
  if ((shebang || GENERIC_SCRIPT.has(extensionOf(path))) && processCapable) return ["Unregistered generic script process/reviewer capability is forbidden by structural authority"];
  return [];
}

function inspectPackageJson(source) {
  let parsed;
  try { parsed = JSON.parse(source); } catch { return ["package.json is not valid JSON"]; }
  const violations = [];
  for (const [name, command] of Object.entries(parsed?.scripts ?? {})) {
    if (typeof command === "string" && /@openai\/codex|(?:^|[;&|\s])codex(?:\.exe|\.cmd|\.bat)?(?:\s|$)/i.test(command)) {
      violations.push(`package script '${name}' cannot own Codex reviewer execution`);
    }
  }
  return violations;
}

function inspectJavaScriptAuthority(path, source) {
  const scriptKind = path.endsWith(".tsx") ? ts.ScriptKind.TSX : path.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, scriptKind);
  const policy = PROCESS_LAUNCH_POLICY[path] ?? null;
  const analysis = analyzeChildProcess(file);
  const violations = [];
  if (hasAlternateRuntimeProcessCapability(file)) violations.push("Alternate runtime/process launcher capability is forbidden outside the canonical structural process manifest");
  if (hasDynamicCodeEvaluation(file)) violations.push("Dynamic code evaluation is forbidden in executable governance surfaces");
  if (!analysis.moduleReferenced) return violations;
  if (!policy) return [...violations, "Process-launch capability is not registered in structural authority manifest"];
  const allowedApis = new Set(policy.apis ?? []);
  const allowedExecutables = new Set((policy.executables ?? []).map((value) => String(value).toLowerCase()));
  if (analysis.dynamicModuleReference) violations.push("Dynamic child_process import/require is forbidden even in allowlisted launchers");
  for (const api of analysis.importedApis) if (!allowedApis.has(api)) violations.push(`Process API ${api} is outside structural authority manifest`);
  for (const call of analysis.calls) {
    if (!allowedApis.has(call.api)) {
      violations.push(`Process call ${call.api} is outside structural authority manifest`);
      continue;
    }
    if (call.command == null) {
      violations.push(`Dynamic ${call.api} executable prevents structural authority proof`);
      continue;
    }
    const executable = normalizeExecutable(call.command);
    if (!allowedExecutables.has(executable.toLowerCase())) violations.push(`Executable ${executable} is outside structural authority manifest for ${path}`);
  }
  return violations;
}

function analyzeChildProcess(file) {
  const aliases = new Map();
  const importedApis = new Set();
  const assignments = [];
  let moduleReferenced = false;
  let dynamicModuleReference = false;
  walk(file, (node) => {
    if (ts.isImportDeclaration(node) && isChildProcessModuleName(node.moduleSpecifier?.text)) {
      moduleReferenced = true;
      if (node.importClause?.name) aliases.set(node.importClause.name.text, "__MODULE__");
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) for (const element of bindings.elements) {
        const imported = element.propertyName?.text ?? element.name.text;
        importedApis.add(imported);
        if (CHILD_EXEC_NAMES.has(imported)) aliases.set(element.name.text, imported);
      }
      if (bindings && ts.isNamespaceImport(bindings)) aliases.set(bindings.name.text, "__MODULE__");
    }
    if (isDynamicChildProcessImport(node)) { moduleReferenced = true; dynamicModuleReference = true; }
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const initializer = unwrapAwait(node.initializer);
      if (isChildProcessModuleExpression(initializer)) {
        moduleReferenced = true;
        if (ts.isIdentifier(node.name)) aliases.set(node.name.text, "__MODULE__");
        if (ts.isObjectBindingPattern(node.name)) for (const element of node.name.elements) {
          if (!ts.isIdentifier(element.name)) continue;
          const imported = element.propertyName && ts.isIdentifier(element.propertyName) ? element.propertyName.text : element.name.text;
          importedApis.add(imported);
          if (CHILD_EXEC_NAMES.has(imported)) aliases.set(element.name.text, imported);
        }
      } else if (ts.isIdentifier(node.name)) assignments.push({ name: node.name.text, expression: initializer });
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) assignments.push({ name: node.left.text, expression: node.right });
  });
  for (let round = 0; round < assignments.length + 2; round += 1) {
    let changed = false;
    for (const assignment of assignments) {
      const target = resolveProcessCallName(assignment.expression, aliases);
      if (!target || aliases.get(assignment.name) === target) continue;
      aliases.set(assignment.name, target); changed = true;
    }
    if (!changed) break;
  }
  const constants = collectStaticValues(file);
  const calls = [];
  walk(file, (node) => {
    if (!ts.isCallExpression(node)) return;
    const api = resolveProcessCallName(node.expression, aliases);
    if (!api) return;
    calls.push({ api, command: evaluateStatic(node.arguments[0], constants) });
  });
  return { moduleReferenced, dynamicModuleReference, importedApis, calls };
}

function isDynamicChildProcessImport(node) {
  return ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0]) && isChildProcessModuleName(node.arguments[0].text);
}
function unwrapAwait(node) { return ts.isAwaitExpression(node) ? node.expression : ts.isParenthesizedExpression(node) ? unwrapAwait(node.expression) : node; }
function isChildProcessModuleExpression(node) {
  const expression = unwrapAwait(node);
  if (isDynamicChildProcessImport(expression)) return true;
  return ts.isCallExpression(expression) && ts.isIdentifier(expression.expression) && expression.expression.text === "require" && expression.arguments.length === 1 && ts.isStringLiteralLike(expression.arguments[0]) && isChildProcessModuleName(expression.arguments[0].text);
}
function isChildProcessModuleName(value) { return ["node:child_process", "child_process"].includes(String(value ?? "")); }

function resolveProcessCallName(expression, aliases) {
  if (!expression) return null;
  if (ts.isParenthesizedExpression(expression)) return resolveProcessCallName(expression.expression, aliases);
  if (ts.isIdentifier(expression)) { const value = aliases.get(expression.text); return value === "__MODULE__" ? null : value ?? null; }
  if (ts.isCallExpression(expression) && ts.isIdentifier(expression.expression) && expression.expression.text === "promisify" && expression.arguments.length) return resolveProcessCallName(expression.arguments[0], aliases);
  if (ts.isCallExpression(expression) && ts.isPropertyAccessExpression(expression.expression) && expression.expression.name.text === "bind") return resolveProcessCallName(expression.expression.expression, aliases);
  if (ts.isPropertyAccessExpression(expression) && CHILD_EXEC_NAMES.has(expression.name.text)) {
    const receiver = unwrapAwait(expression.expression);
    if (isChildProcessModuleExpression(receiver)) return expression.name.text;
    if (ts.isIdentifier(receiver) && aliases.get(receiver.text) === "__MODULE__") return expression.name.text;
  }
  if (ts.isElementAccessExpression(expression) && ts.isStringLiteralLike(expression.argumentExpression) && CHILD_EXEC_NAMES.has(expression.argumentExpression.text)) {
    const receiver = unwrapAwait(expression.expression);
    if (isChildProcessModuleExpression(receiver)) return expression.argumentExpression.text;
    if (ts.isIdentifier(receiver) && aliases.get(receiver.text) === "__MODULE__") return expression.argumentExpression.text;
  }
  return null;
}

function collectStaticValues(file) {
  const constants = new Map();
  const declarations = [];
  walk(file, (node) => { if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) declarations.push(node); });
  for (let round = 0; round < declarations.length + 2; round += 1) {
    let changed = false;
    for (const declaration of declarations) {
      const value = evaluateStatic(declaration.initializer, constants);
      if (value == null || JSON.stringify(constants.get(declaration.name.text)) === JSON.stringify(value)) continue;
      constants.set(declaration.name.text, value); changed = true;
    }
    if (!changed) break;
  }
  return constants;
}
function evaluateStatic(node, constants) {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isParenthesizedExpression(node)) return evaluateStatic(node.expression, constants);
  if (ts.isIdentifier(node)) return constants.get(node.text) ?? null;
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "process" && node.name.text === "execPath") return "$NODE";
  if (ts.isTemplateExpression(node)) {
    let value = node.head.text;
    for (const span of node.templateSpans) { const part = evaluateStatic(span.expression, constants); if (typeof part !== "string") return null; value += part + span.literal.text; }
    return value;
  }
  if (ts.isArrayLiteralExpression(node)) {
    const values = node.elements.map((item) => evaluateStatic(item, constants));
    return values.every((value) => typeof value === "string") ? values : null;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = evaluateStatic(node.left, constants), right = evaluateStatic(node.right, constants);
    return typeof left === "string" && typeof right === "string" ? left + right : null;
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "join") {
    const receiver = evaluateStatic(node.expression.expression, constants);
    const separator = node.arguments.length ? evaluateStatic(node.arguments[0], constants) : ",";
    if (Array.isArray(receiver) && typeof separator === "string") return receiver.join(separator);
  }
  return null;
}

function hasAlternateRuntimeProcessCapability(file) {
  let found = false;
  walk(file, (node) => {
    if (ts.isImportDeclaration(node) && ["node:worker_threads", "node:cluster"].includes(String(node.moduleSpecifier?.text ?? ""))) found = true;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require" && ["node:worker_threads", "node:cluster"].includes(String(node.arguments[0]?.text ?? ""))) found = true;
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "createRequire") found = true;
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "Bun" && node.expression.name.text === "spawn") found = true;
    if (ts.isNewExpression(node) && ts.isPropertyAccessExpression(node.expression) && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === "Deno" && node.expression.name.text === "Command") found = true;
  });
  return found;
}
function hasDynamicCodeEvaluation(file) {
  let found = false;
  walk(file, (node) => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "eval") found = true;
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "Function") found = true;
  });
  return found;
}

function inspectPowerShellAuthority(path, source) {
  const processCapable = /\bStart-Process\b|\bInvoke-Expression\b|\biex\b|(^|[;{]\s*)&\s*(?:\$|[A-Za-z])/im.test(source);
  if (!processCapable) return [];
  if (!PROCESS_LAUNCH_POLICY[path]?.powershell) return ["PowerShell process-launch capability is not registered in structural authority manifest"];
  if (/@openai\/codex|(?:^|[^A-Za-z0-9_.-])codex(?:\.exe|\.cmd|\.bat)?(?:[^A-Za-z0-9_.-]|$)/im.test(source)) return ["Allowlisted PowerShell tooling cannot own Codex reviewer authority"];
  return [];
}
function inspectPythonAuthority(path, source) {
  const processCapable = /(^|\n)\s*(?:from\s+subprocess\s+import|import\s+subprocess\b|import\s+os\b)|\bsubprocess\s*\.|\bos\s*\.\s*(?:system|popen)\s*\(/im.test(source);
  if (!processCapable) return [];
  if (!PROCESS_LAUNCH_POLICY[path]?.python) return ["Python process-launch capability is not registered in structural authority manifest"];
  return [];
}

function validateCanonicalReviewerLauncher(source) {
  const required = [
    /spawnSync\(process\.execPath,/,
    /CODEX_AUTOMATED_ADAPTER_UNSUPPORTED/,
    /const codexEntrypoint = join\(packageRoot, "bin", "codex\.js"\)/,
    /installedVersion !== codexVersion/,
    /spawnSync\(process\.execPath, \[codexEntrypoint,/,
    /env: buildReviewerEnv\(process\.env\)/,
    /"exec"/,
    /"--ephemeral"/,
    /"-s",\s*"read-only"/,
    /"--output-schema",\s*CODEX_AUDIT_RESULT_SCHEMA_PATH,\s*"-"/,
  ];
  return required.every((pattern) => pattern.test(source)) ? [] : ["Canonical reviewer launcher shape does not match structural authority contract"];
}
function normalizeExecutable(command) {
  if (command === "$NODE") return "$NODE";
  const normalized = String(command ?? "").trim().replaceAll("\\", "/");
  return normalized.slice(normalized.lastIndexOf("/") + 1).toLowerCase();
}
function normalizePath(value) { return String(value ?? "").replaceAll("\\", "/"); }
function extensionOf(path) { const index = path.lastIndexOf("."); return index < 0 ? "" : path.slice(index).toLowerCase(); }
function walk(node, visit) { visit(node); ts.forEachChild(node, (child) => walk(child, visit)); }
