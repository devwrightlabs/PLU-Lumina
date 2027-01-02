#!/usr/bin/env node
// Fails the build if custody routes, handlers, balance writes, or the vault operator secret return.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HELD_MIGRATION = "cloudflare/migrations/0005_archive_custody_tables.sql";
const GUARD = "scripts/check-no-custody-code.mjs";
const SOURCE_ROOTS = [
  "cloudflare/worker/src/",
  "artifacts/api-server/src/",
  "artifacts/lumina/src/",
  "artifacts/lumina-mobile/",
];
const CUSTODY_WORD = /deposit|withdraw(?:al)?|vault/i;
const ROUTE_CONTEXT = /(?:apiPath|pathname|router\.|app\.|\.(?:get|post|put|patch|delete|all)\s*\(|fetch\s*\(|apiJson|["'`]\/(?:api\/)?v1\/)/i;
const BALANCE_MUTATION = /(?:method\s*[:=]\s*["'](?:POST|PUT|PATCH|DELETE)["']|\.(?:post|put|patch|delete)\s*\(|router\.(?:post|put|patch|delete))[^\n]*balance|balance[^\n]*(?:method\s*[:=]\s*["'](?:POST|PUT|PATCH|DELETE)["'])|(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+user_balances/i;
const SECRET = "PI_VAULT_OPERATOR_SECRET";

const files = [...new Set(execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
  cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
}).split("\0").filter(Boolean))];

const violations = [];

function allowedStub(file, line) {
  if (file === "cloudflare/worker/src/legacy-worker.js") {
    return line.includes("removedCustody") ||
      line.includes("/v1/payments/") ||
      line.includes("/(balance|payments)") ||
      line.includes('apiPath === "/v1/withdrawals"') ||
      line.includes("CUSTODY_REMOVED") ||
      line.includes("/v1/sandbox/seed-deposit");
  }
  if (file === "artifacts/api-server/src/routes/payments.ts") {
    return line.includes("/v1/payments/:id/approve") ||
      line.includes("/v1/payments/:id/complete") ||
      line.includes("CUSTODY_REMOVED") ||
      line.includes("Removed deposit endpoints");
  }
  return false;
}

for (const file of files) {
  if (file.split("/").some((part) => part === "node_modules" || part === "dist")) continue;
  if (file === GUARD || file === HELD_MIGRATION) continue;
  const absolute = path.join(root, file);
  let text;
  try {
    if (!fs.lstatSync(absolute).isFile()) continue;
    text = fs.readFileSync(absolute, "utf8");
  } catch {
    continue;
  }
  if (text.includes("\0")) continue;
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    const where = file + ":" + (index + 1);
    if (line.includes(SECRET)) {
      violations.push(where + ": " + SECRET + " is forbidden");
    }
    const inSource = SOURCE_ROOTS.some((prefix) => file.startsWith(prefix));
    if (!inSource) return;
    if (allowedStub(file, line)) return;
    const handlerName = /\b(?:function|const|let|var|async function)\s+\w*(?:deposit|withdraw(?:al)?|vault)\w*/i.test(line) ||
      /\b\w*(?:Deposit|Withdrawal|Withdraw|Vault)\w*\s*[:=]\s*(?:async\s*)?\(/.test(line);
    if ((CUSTODY_WORD.test(line) && ROUTE_CONTEXT.test(line)) || handlerName) {
      violations.push(where + ": custody route or handler");
    }
    if (BALANCE_MUTATION.test(line)) {
      violations.push(where + ": balance mutation");
    }
  });
}

if (violations.length) {
  console.error("Custody-code guard failed:");
  for (const violation of violations) console.error("  " + violation);
  process.exit(1);
}
console.log("No custody routes, balance writes, or vault operator secret found.");
