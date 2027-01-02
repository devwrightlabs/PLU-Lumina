#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const README = "artifacts/api-server/README.md";
const PARKED = "PARKED: the Express api-server must not be deployed until its Soroban vault-deposit code (payments.ts complete, lib/sorobanClient.ts) is removed or reviewed by Legal and passes the CTO Ship Gate; a vault confirmation timeout is currently treated as success.";
const LEGACY_REPLIT = "artifacts/api-server/.replit-artifact/artifact.toml";
// Preserve the existing Replit artifact configuration, but reject changes to it.
const LEGACY_REPLIT_BLOB = "814b9ad51b47b2302b7364ccb37849767aec680e";

const DEPLOY_FILE = /^(?:Dockerfile(?:\..*)?|.*\.Dockerfile|Containerfile(?:\..*)?|(?:docker-)?compose(?:\..*)?\.ya?ml|wrangler(?:\..*)?\.(?:toml|json|jsonc)|railway\.(?:json|toml)|render\.ya?ml|fly\.toml|vercel\.json|netlify\.toml|nixpacks\.toml|Procfile(?:\..*)?|app\.ya?ml|cloudbuild.*\.ya?ml|serverless.*\.ya?ml|\.replit|artifact\.toml|.*deploy.*\.(?:sh|mjs|js|cjs|ts|json|ya?ml|toml))$/i;
const API_REFERENCE = /api-server/i;
const violations = [];

function read(file) {
  const absolute = path.join(root, file);
  try {
    if (!fs.lstatSync(absolute).isFile()) return null;
    return fs.readFileSync(absolute, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

const readme = read(README);
if (readme === null || !readme.split(/\r?\n/).includes(PARKED)) {
  violations.push(README + ": required PARKED line is missing or changed");
}

const files = [...new Set(execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
  cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
}).split("\0").filter(Boolean))];

for (const file of files) {
  if (file.split("/").slice(0, -1).some((part) => ["node_modules", "dist"].includes(part))) continue;
  const base = path.posix.basename(file);
  const inside = file.startsWith("artifacts/api-server/");
  const isDeploy = DEPLOY_FILE.test(base);
  const isWorkflow = file.startsWith(".github/workflows/");
  const isPackage = base === "package.json";
  if (!isDeploy && !isWorkflow && !isPackage) continue;
  const text = read(file);
  if (text === null) continue;

  if (file === LEGACY_REPLIT && fs.existsSync(path.join(root, file))) {
    const blob = execFileSync("git", ["hash-object", file], { cwd: root, encoding: "utf8" }).trim();
    if (blob === LEGACY_REPLIT_BLOB) continue;
  }

  if (isDeploy && (inside || API_REFERENCE.test(file) || API_REFERENCE.test(text))) {
    violations.push(file + ": deployment configuration for the parked api-server is forbidden");
  }

  if (isWorkflow && API_REFERENCE.test(text) && /\b(?:deploy(?:ment)?|publish)\b/i.test(text)) {
    // The existing workflow builds other apps in separate steps; inspect each api-server command.
    const commands = text.replace(/\\\r?\n\s*/g, " ").split(/\r?\n/);
    if (commands.some((command) => API_REFERENCE.test(command) && /\b(?:deploy|publish)\b/i.test(command))) {
      violations.push(file + ": workflow deploys the parked api-server");
    } else if (inside || /deploy/i.test(base)) {
      violations.push(file + ": deployment workflow references the parked api-server");
    }
  }

  if (isPackage) {
    let scripts = {};
    try { scripts = JSON.parse(text).scripts ?? {}; } catch {
      if (inside) violations.push(file + ": cannot read package scripts");
      continue;
    }
    for (const [name, command] of Object.entries(scripts)) {
      if ((inside || API_REFERENCE.test(String(command))) &&
          (/\bdeploy/i.test(name) || /\bdeploy\b/i.test(String(command)))) {
        violations.push(file + ": script '" + name + "' deploys the parked api-server");
      }
    }
  }
}

if (violations.length) {
  console.error("Parked api-server guard failed:");
  for (const violation of violations) console.error("  " + violation);
  process.exitCode = 1;
} else {
  console.log("API server remains parked; no api-server deployment configuration added.");
}
