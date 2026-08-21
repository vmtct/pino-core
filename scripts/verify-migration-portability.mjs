import { readdirSync, readFileSync } from "node:fs";

const migrationFiles = readdirSync(new URL("../migrations/", import.meta.url))
  .filter((name) => name.endsWith(".sql"));

for (const name of migrationFiles) {
  const sql = readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
  if (sql.includes("\r\n")) {
    throw new Error(`${name} uses CRLF line endings, which remote D1 migrations can misparse when triggers are present; migrations must use LF`);
  }
  if (/SELECT\s+CASE\s+WHEN[\s\S]*?RAISE\s*\(/i.test(sql)) {
    throw new Error(`${name} uses SELECT CASE WHEN ... RAISE(), which remote D1 rejects inside triggers; use SELECT RAISE() WHERE instead`);
  }
}

console.log(`Verified ${migrationFiles.length} migrations for remote D1 trigger portability.`);
