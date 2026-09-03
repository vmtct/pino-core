import ts from "typescript";

const CODEX_BASENAMES = new Set(["codex", "codex.exe", "codex.cmd", "codex.bat"]);
const CODEX_ACTION = /^(?:exec|review|run)(?:\s|$)/i;
const JS_LIKE = new Set([".mjs", ".js", ".cjs", ".ts", ".tsx"]);
const SHELL_LIKE = new Set([".ps1", ".sh", ".yml", ".yaml", ".cmd", ".bat", ".py"]);
const CHILD_EXEC_NAMES = new Set(["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync"]);

export function findCodexInvocationViolations(relativePath, content) {
  const path = String(relativePath ?? "").replaceAll("\\", "/");
  const source = String(content ?? "");
  if (path === "package.json") return inspectPackageJson(source);
  const extension = path.slice(path.lastIndexOf(".")).toLowerCase();
  if (JS_LIKE.has(extension)) return inspectJavaScriptLike(path, source);
  if (SHELL_LIKE.has(extension)) return inspectShellLike(path, source);
  return [];
}

function inspectPackageJson(source) {
  let parsed;
  try { parsed = JSON.parse(source); } catch { return ["package.json is not valid JSON"]; }
  const violations = [];
  for (const [name, command] of Object.entries(parsed?.scripts ?? {})) {
    if (typeof command !== "string") continue;
    if (containsCodexShellInvocation(command) || /@openai\/codex/i.test(command)) violations.push(`package script '${name}' invokes Codex outside PRE-MAIN audit scope`);
  }
  return violations;
}
function inspectJavaScriptLike(path, source) {
  const scriptKind = path.endsWith(".tsx") ? ts.ScriptKind.TSX : path.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, scriptKind);
  const constants = collectStaticValues(file);
  const childExecAliases = collectChildProcessAliases(file);
  const violations = [];
  walk(file, (node) => {
    if (!ts.isCallExpression(node)) return;
    const callName = resolveChildProcessCallName(node.expression, childExecAliases);
    if (!callName) return;
    const command = evaluateStatic(node.arguments[0], constants);
    if (typeof command !== "string") {
      violations.push("Dynamic child-process command prevents proving Codex confinement");
      return;
    }
    const argv = evaluateStatic(node.arguments[1], constants);
    if (Array.isArray(argv) && argv.some((value) => /@openai\/codex/i.test(String(value)) || isCodexExecutable(value))) {
      violations.push("Codex child-process argument is outside PRE-MAIN audit scope");
      return;
    }
    if (isPackageRunner(command) && node.arguments.length > 1 && !Array.isArray(argv)) {
      violations.push("Dynamic package-runner arguments prevent proving Codex confinement");
      return;
    }
    if (["exec", "execSync"].includes(callName)) {
      if (containsCodexShellInvocation(command)) violations.push("Codex child-process execution is outside PRE-MAIN audit scope");
      return;
    }
    if (isCodexExecutable(command)) violations.push("Codex child-process execution is outside PRE-MAIN audit scope");
  });
  if (path === "scripts/independent-pre-main-audit.mjs") {
    const canonical = /spawnSync\(launcher\.executable,[\s\S]*?@openai\/codex@\$\{codexVersion\}[\s\S]*?"exec"[\s\S]*?"--ephemeral"[\s\S]*?"-s", "read-only"[\s\S]*?"review"[\s\S]*?"-"/m.test(source);
    if (canonical) violations.push("Canonical PRE-MAIN Codex reviewer invocation");
  }
  return [...new Set(violations)];
}

function collectStaticValues(file) {
  const constants = new Map();
  const declarations = [];
  walk(file, (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) declarations.push(node);
  });
  for (let round = 0; round < declarations.length + 2; round += 1) {
    let changed = false;
    for (const declaration of declarations) {
      const value = evaluateStatic(declaration.initializer, constants);
      if (value == null) continue;
      const previous = constants.get(declaration.name.text);
      if (JSON.stringify(previous) === JSON.stringify(value)) continue;
      constants.set(declaration.name.text, value);
      changed = true;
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
  if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "process" && node.name.text === "execPath") {
    return process.execPath;
  }
  if (ts.isTemplateExpression(node)) {
    let value = node.head.text;
    for (const span of node.templateSpans) {
      const part = evaluateStatic(span.expression, constants);
      if (typeof part !== "string") return null;
      value += part + span.literal.text;
    }
    return value;
  }
  if (ts.isArrayLiteralExpression(node)) {
    const values = node.elements.map((item) => evaluateStatic(item, constants));
    return values.every((value) => typeof value === "string") ? values : null;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = evaluateStatic(node.left, constants);
    const right = evaluateStatic(node.right, constants);
    return typeof left === "string" && typeof right === "string" ? left + right : null;
  }
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "join") {
    const receiver = evaluateStatic(node.expression.expression, constants);
    const separator = node.arguments.length ? evaluateStatic(node.arguments[0], constants) : ",";
    if (Array.isArray(receiver) && typeof separator === "string") return receiver.join(separator);
  }
  return null;
}

function collectChildProcessAliases(file) {
  const aliases = new Map();
  const assignments = [];
  walk(file, (node) => {
    if (ts.isImportDeclaration(node) && isChildProcessModuleName(node.moduleSpecifier?.text)) {
      if (node.importClause?.name) aliases.set(node.importClause.name.text, "__CHILD_PROCESS_MODULE__");
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          const imported = element.propertyName?.text ?? element.name.text;
          if (CHILD_EXEC_NAMES.has(imported)) aliases.set(element.name.text, imported);
        }
      } else if (bindings && ts.isNamespaceImport(bindings)) {
        aliases.set(bindings.name.text, "__CHILD_PROCESS_MODULE__");
      }
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0]) && isChildProcessModuleName(node.arguments[0].text)) {
      // Dynamic imports cannot be proven safe if their result is later used to launch processes.
    }
    if (ts.isVariableDeclaration(node) && node.initializer) {
      if (ts.isIdentifier(node.name) && ts.isAwaitExpression(node.initializer) && ts.isCallExpression(node.initializer.expression) && node.initializer.expression.expression.kind === ts.SyntaxKind.ImportKeyword && node.initializer.expression.arguments.length === 1 && ts.isStringLiteralLike(node.initializer.expression.arguments[0]) && isChildProcessModuleName(node.initializer.expression.arguments[0].text)) aliases.set(node.name.text, "__CHILD_PROCESS_MODULE__");
      if (ts.isIdentifier(node.name) && ts.isCallExpression(node.initializer) && node.initializer.expression.kind === ts.SyntaxKind.ImportKeyword && node.initializer.arguments.length === 1 && ts.isStringLiteralLike(node.initializer.arguments[0]) && isChildProcessModuleName(node.initializer.arguments[0].text)) aliases.set(node.name.text, "__CHILD_PROCESS_MODULE__");
      if (ts.isIdentifier(node.name)) {
        if (isChildProcessModuleExpression(node.initializer)) aliases.set(node.name.text, "__CHILD_PROCESS_MODULE__");
        else assignments.push({ name: node.name.text, expression: node.initializer });
      }
      if (ts.isObjectBindingPattern(node.name) && isChildProcessModuleExpression(node.initializer)) {
        for (const element of node.name.elements) {
          if (!ts.isIdentifier(element.name)) continue;
          const imported = ts.isIdentifier(element.propertyName) ? element.propertyName.text : element.name.text;
          if (CHILD_EXEC_NAMES.has(imported)) aliases.set(element.name.text, imported);
        }
      }
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) {
      assignments.push({ name: node.left.text, expression: node.right });
    }
  });
  for (let round = 0; round < assignments.length + 2; round += 1) {
    let changed = false;
    for (const assignment of assignments) {
      const target = resolveChildProcessCallName(assignment.expression, aliases);
      if (!target || aliases.get(assignment.name) === target) continue;
      aliases.set(assignment.name, target);
      changed = true;
    }
    if (!changed) break;
  }
  return aliases;
}

function resolveChildProcessCallName(expression, aliases) {
  if (!expression) return null;
  if (ts.isParenthesizedExpression(expression)) return resolveChildProcessCallName(expression.expression, aliases);
  if (ts.isIdentifier(expression)) {
    const resolved = aliases.get(expression.text);
    return resolved === "__CHILD_PROCESS_MODULE__" ? null : resolved ?? null;
  }
  if (ts.isCallExpression(expression)) {
    if (ts.isIdentifier(expression.expression) && expression.expression.text === "promisify" && expression.arguments.length >= 1) {
      return resolveChildProcessCallName(expression.arguments[0], aliases);
    }
    if (ts.isPropertyAccessExpression(expression.expression) && expression.expression.name.text === "bind") {
      return resolveChildProcessCallName(expression.expression.expression, aliases);
    }
  }
  if (ts.isPropertyAccessExpression(expression) && CHILD_EXEC_NAMES.has(expression.name.text)) {
    const receiver = expression.expression;
    if (isChildProcessModuleExpression(receiver)) return expression.name.text;
    if (ts.isIdentifier(receiver) && aliases.get(receiver.text) === "__CHILD_PROCESS_MODULE__") return expression.name.text;
  }
  if (ts.isElementAccessExpression(expression) && ts.isStringLiteralLike(expression.argumentExpression) && CHILD_EXEC_NAMES.has(expression.argumentExpression.text)) {
    const receiver = expression.expression;
    if (isChildProcessModuleExpression(receiver)) return expression.argumentExpression.text;
    if (ts.isIdentifier(receiver) && aliases.get(receiver.text) === "__CHILD_PROCESS_MODULE__") return expression.argumentExpression.text;
  }
  return null;
}
function isChildProcessModuleExpression(expression) {
  return ts.isCallExpression(expression)
    && ts.isIdentifier(expression.expression)
    && expression.expression.text === "require"
    && expression.arguments.length === 1
    && ts.isStringLiteralLike(expression.arguments[0])
    && isChildProcessModuleName(expression.arguments[0].text);
}

function isChildProcessModuleName(value) {
  return ["node:child_process", "child_process"].includes(String(value ?? ""));
}

function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function inspectShellLike(path, source) {
  const constants = collectShellConstants(source);
  let expanded = source;
  for (const [name, value] of constants) {
    expanded = expanded.replace(new RegExp(`\\$\\{?${escapeRegex(name)}\\}?`, "gi"), value);
    expanded = expanded.replace(new RegExp(`%${escapeRegex(name)}%`, "gi"), value);
  }
  const violations = [];
  if (path.endsWith(".py") && /\b(?:subprocess\.(?:run|Popen|call|check_call|check_output)|os\.(?:system|popen)|exec|eval)\s*\(/i.test(source) && /codex|@openai\/codex/i.test(source)) violations.push("Codex Python process execution is outside PRE-MAIN audit scope");
  if (/\b(?:Invoke-Expression|iex)\b/i.test(expanded) && /codex|@openai\/codex/i.test(expanded)) violations.push("Codex PowerShell expression execution is outside PRE-MAIN audit scope");
  if (containsCodexShellInvocation(expanded)) violations.push("Codex shell execution is outside PRE-MAIN audit scope");
  if (/@openai\/codex/i.test(source)) violations.push("Codex npm package is outside PRE-MAIN audit scope");
  return violations;
}
function collectShellConstants(source) {
  const constants = new Map();
  const lines = String(source).replace(/\r\n/g, "\n").split("\n");
  for (let round = 0; round < lines.length + 2; round += 1) {
    let changed = false;
    for (const line of lines) {
      const ps = line.match(/^\s*\$([A-Za-z_][\w]*)\s*=\s*(.+?)\s*;?\s*$/);
      const sh = line.match(/^\s*(?:export\s+)?([A-Za-z_][\w]*)\s*=\s*(.+?)\s*$/);
      const cmd = line.match(/^\s*(?:set\s+)(?:"?)([A-Za-z_][\w]*)=(.*?)(?:"?)\s*$/i);
      const match = ps ?? cmd ?? sh;
      if (!match) continue;
      const value = evaluateShellString(match[2], constants);
      if (value == null || constants.get(match[1]) === value) continue;
      constants.set(match[1], value);
      changed = true;
    }
    if (!changed) break;
  }
  return constants;
}

function evaluateShellString(expression, constants) {
  let value = String(expression).trim().replace(/;$/, "").trim();
  for (const [name, replacement] of constants) {
    value = value.replace(new RegExp(`\\$\\{?${escapeRegex(name)}\\}?`, "gi"), replacement);
    value = value.replace(new RegExp(`%${escapeRegex(name)}%`, "gi"), replacement);
  }
  const quotedParts = [...value.matchAll(/["']([^"']*)["']/g)].map((match) => match[1]);
  if (quotedParts.length && value.replace(/["'][^"']*["']/g, "").replace(/[+\s]/g, "") === "") return quotedParts.join("");
  const concatParts = value.split("+").map((part) => part.trim().replace(/^(["'])(.*)\1$/, "$2"));
  if (concatParts.length > 1 && concatParts.every((part) => /^[A-Za-z0-9_.-]+$/.test(part))) return concatParts.join("");
  if (/^[A-Za-z0-9_.-]+$/.test(value)) return value;
  return null;
}
function containsCodexShellInvocation(command) {
  const text = String(command ?? "");
  const executable = String.raw`codex(?:\.exe|\.cmd|\.bat)?`;
  const packageRunner = String.raw`(?:npx(?:\.cmd)?|npm(?:\.cmd)?\s+exec|pnpm(?:\.cmd)?\s+dlx|yarn(?:\.cmd)?\s+dlx|bunx(?:\.exe|\.cmd)?)`;
  return new RegExp(String.raw`(?:^|[;&|]\s*|\brun:\s*|^-\s*)["']?${executable}["']?(?:\s|$)`, "im").test(text)
    || new RegExp(String.raw`\bStart-Process\s+(?:-FilePath\s+)?["']?${executable}["']?(?:\s|$)`, "i").test(text)
    || new RegExp(String.raw`\b${packageRunner}\b[^\r\n;&|]*@openai\/codex(?:@[A-Za-z0-9._-]+)?(?:\s|$)`, "i").test(text);
}

function isPackageRunner(command) {
  const normalized = String(command ?? "").trim().replaceAll("\\", "/");
  const basename = normalized.slice(normalized.lastIndexOf("/") + 1).toLowerCase();
  return new Set(["npx", "npx.cmd", "npm", "npm.cmd", "pnpm", "pnpm.cmd", "yarn", "yarn.cmd", "bunx", "bunx.cmd", "bunx.exe"]).has(basename);
}

function isCodexExecutable(command) {
  const normalized = String(command ?? "").trim().replaceAll("\\", "/");
  const basename = normalized.slice(normalized.lastIndexOf("/") + 1).toLowerCase();
  return CODEX_BASENAMES.has(basename);
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
