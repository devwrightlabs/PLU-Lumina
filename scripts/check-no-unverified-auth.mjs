#!/usr/bin/env node
// Checks tracked text files for demo sessions and Pi auth requests that send a
// username without a Pi access token. Run after installing workspace dependencies.
//
// JS/TS files are parsed and local constant/variable references are followed for
// request URLs and bodies. Other text files use a documented textual fallback:
// a request line (plus the following lines within the same command/block) is
// flagged when it names a Pi auth path and a username field without accessToken.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));
const ts = require("typescript");

const SELF = "scripts/check-no-unverified-auth.mjs";
// Exact files whose tests deliberately send rejected authentication fixtures.
const ALLOWLIST = new Set([
  "artifacts/lumina/test/mobile-auth-worker.test.mjs",
]);
const EXCLUDED_DIRS = new Set(["node_modules", "dist", "build", "out", "coverage", ".next", ".expo", ".turbo"]);

const AUTH_PATH = /\/auth\/pi(?![\w-])|\/pi\/auth\/v1\/login(?![\w-])/;
const LEGACY_PATH = /(?<!\/v1)\/api\/auth\/pi(?![\w-])/;
const REQUEST_NAMES = new Set([
  "fetch", "axios", "post", "put", "patch", "send", "request",
  "apiJson", "api", "apiFetch", "requestJson", "open",
]);
const JS_EXT = /\.(?:[cm]?[jt]sx?)$/i;

const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  .split("\0").filter(Boolean);
const violations = [];

function propertyName(node) {
  if (!node) return "";
  if (ts.isIdentifier(node) || ts.isStringLiteral(node) || ts.isNumericLiteral(node)) return node.text;
  return "";
}

function callName(call) {
  const e = call.expression;
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  if (ts.isElementAccessExpression(e) && e.argumentExpression) return propertyName(e.argumentExpression);
  return "";
}

function scanJs(file, text, report) {
  const kind = /\.ts$/i.test(file) || /\.[cm]ts$/i.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.TSX;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const declarations = new Map();

  function add(name, value) {
    if (!declarations.has(name)) declarations.set(name, []);
    declarations.get(name).push(value);
  }
  (function collect(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      add(node.name.text, node.initializer);
    } else if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer)) {
      for (const d of node.initializer.declarations) {
        if (ts.isIdentifier(d.name)) add(d.name.text, node.expression);
      }
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(node.left)) {
      add(node.left.text, node.right);
    }
    ts.forEachChild(node, collect);
  })(sf);

  function walk(node, seen, visit) {
    if (!node || seen.has(node)) return;
    seen.add(node);
    visit(node);
    // Don't pull in enclosing callback definitions; inspect request expressions only.
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      const isPropertyName = parent && (
        (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node)
      );
      if (!isPropertyName) {
        for (const value of declarations.get(node.text) || []) walk(value, seen, visit);
      }
    }
    ts.forEachChild(node, (child) => walk(child, seen, visit));
  }

  function containsAuthPath(node, pattern = AUTH_PATH) {
    let found = false;
    walk(node, new Set(), (n) => {
      if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ||
           ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) && pattern.test(n.text)) {
        found = true;
      }
    });
    return found;
  }

  function fields(nodes) {
    let username = false;
    let accessToken = false;
    let queryUsername = false;
    let queryToken = false;
    const seen = new Set();
    for (const node of nodes) {
      walk(node, seen, (n) => {
        if (ts.isShorthandPropertyAssignment(n)) {
          if (n.name.text === "username") username = true;
          if (n.name.text === "accessToken") accessToken = true;
        } else if (ts.isPropertyAssignment(n)) {
          const name = propertyName(n.name);
          if (name === "username") username = true;
          if (name === "accessToken") {
            const v = n.initializer;
            const empty =
              (ts.isStringLiteral(v) && !v.text.trim()) ||
              (ts.isNoSubstitutionTemplateLiteral(v) && !v.text.trim()) ||
              v.kind === ts.SyntaxKind.NullKeyword ||
              (ts.isIdentifier(v) && v.text === "undefined");
            if (!empty) accessToken = true;
          }
        } else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
          if (/["']username["']\s*:/.test(n.text) || /(?:^|[?&])username=/.test(n.text)) queryUsername = true;
          if (/["']accessToken["']\s*:\s*["'][^"']+["']/.test(n.text) || /(?:^|[?&])accessToken=[^&]+/.test(n.text)) queryToken = true;
        } else if (ts.isCallExpression(n) && ["append", "set"].includes(callName(n))) {
          const key = propertyName(n.arguments[0]);
          if (key === "username") username = true;
          if (key === "accessToken") accessToken = true;
        }
      });
    }
    return { username: username || queryUsername, accessToken: accessToken || queryToken };
  }

  function chainRoot(node) {
    let current = node;
    while (current.parent) {
      const p = current.parent;
      if ((ts.isPropertyAccessExpression(p) && p.expression === current) ||
          (ts.isCallExpression(p) && p.expression === current)) {
        current = p;
      } else break;
    }
    return current;
  }

  function chainCalls(node) {
    const calls = [];
    let current = node;
    while (current) {
      if (ts.isCallExpression(current)) {
        calls.unshift(current);
        current = current.expression;
      } else if (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
        current = current.expression;
      } else break;
    }
    return calls;
  }

  const reported = new Set();
  (function visit(node) {
    if (ts.isCallExpression(node) && REQUEST_NAMES.has(callName(node))) {
      const top = chainRoot(node);
      if (ts.isCallExpression(top) && !reported.has(top)) {
        const calls = chainCalls(top).filter((c) => REQUEST_NAMES.has(callName(c)));
        const urlNodes = [];
        const bodyNodes = [];
        for (const c of calls) {
          const name = callName(c);
          if (name === "send") {
            bodyNodes.push(...c.arguments);
            continue;
          }
          if (name === "open") {
            // XMLHttpRequest.open(method, url)
            if (c.arguments[1]) urlNodes.push(c.arguments[1]);
            continue;
          }
          if (c.arguments[0]) urlNodes.push(c.arguments[0]);

          // Request wrappers such as request(app) have no URL; the next call does.
          for (const arg of c.arguments.slice(1)) {
            if (ts.isObjectLiteralExpression(arg)) {
              let hasEnvelope = false;
              for (const p of arg.properties) {
                const key = propertyName(p.name);
                if (["body", "data", "json", "params", "searchParams"].includes(key)) {
                  hasEnvelope = true;
                  if (ts.isPropertyAssignment(p)) bodyNodes.push(p.initializer);
                  else if (ts.isShorthandPropertyAssignment(p)) bodyNodes.push(p.name);
                }
              }
              if (!hasEnvelope) bodyNodes.push(arg);
            } else {
              bodyNodes.push(arg);
            }
          }
          // Axios-style request config can contain both url and data.
          if (c.arguments[0] && ts.isObjectLiteralExpression(c.arguments[0])) {
            for (const p of c.arguments[0].properties) {
              if (ts.isPropertyAssignment(p) && ["body", "data"].includes(propertyName(p.name))) bodyNodes.push(p.initializer);
            }
          }
        }

        // XMLHttpRequest sends its payload through a separate xhr.send(body).
        for (const c of calls) {
          if (callName(c) === "open" && ts.isPropertyAccessExpression(c.expression)) {
            const xhr = c.expression.expression.getText(sf);
            (function findSend(n) {
              if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) &&
                  n.expression.name.text === "send" && n.expression.expression.getText(sf) === xhr) {
                bodyNodes.push(...n.arguments);
              }
              ts.forEachChild(n, findSend);
            })(sf);
          }
        }

        if (urlNodes.some((u) => containsAuthPath(u))) {
          const body = fields(bodyNodes);
          const query = fields(urlNodes);
          const username = body.username || query.username;
          const accessToken = body.accessToken || query.accessToken;
          if (username && !accessToken) {
            reported.add(top);
            const legacy = urlNodes.some((u) => containsAuthPath(u, LEGACY_PATH));
            report(node.getStart(sf), legacy
              ? "request to /api/auth/pi sends username without accessToken"
              : "Pi authentication request sends username without accessToken");
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  })(sf);
}

function scanText(file, text, reportLines) {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!AUTH_PATH.test(lines[i])) continue;
    let end = i;
    // Follow line continuations, commonly used by curl commands.
    while (end + 1 < lines.length && /\\\s*$/.test(lines[end])) end++;
    const chunk = lines.slice(i, end + 1).join("\n");
    if (!/\b(?:fetch|curl|axios|wget|xhr|request|post)\b/i.test(chunk)) continue;
    const username = /["']?\busername["']?\s*[:=]/.test(chunk);
    const tokenField = chunk.match(/["']?\baccessToken["']?\s*(?:[:=]\s*([^,}&\s]+)|(?=[,}]))/);
    const token = Boolean(tokenField) && !["", '""', "''", "null", "undefined"].includes(tokenField[1] ?? "shorthand");
    if (username && !token) {
      reportLines(i + 1, LEGACY_PATH.test(chunk)
        ? "request to /api/auth/pi sends username without accessToken"
        : "Pi authentication request sends username without accessToken");
    }
  }
}

for (const file of files) {
  if (file === SELF || ALLOWLIST.has(file)) continue;
  if (file.split("/").slice(0, -1).some((part) => EXCLUDED_DIRS.has(part))) continue;
  const absolute = path.join(root, file);
  let stat;
  try { stat = fs.lstatSync(absolute); } catch (error) {
    if (error.code === "ENOENT") continue;
    throw error;
  }
  if (!stat.isFile()) continue;
  const buffer = fs.readFileSync(absolute);
  if (buffer.includes(0)) continue;
  const text = buffer.toString("utf8");
  const lineAt = (index) => text.slice(0, index).split("\n").length;
  const reportLine = (line, message) => violations.push(file + ":" + line + ": " + message);
  const report = (index, message) => reportLine(lineAt(index), message);

  for (const match of text.matchAll(/demo_jwt/g)) {
    report(match.index, "demo_jwt is forbidden; use a server-verified Pi session");
    break;
  }

  if (AUTH_PATH.test(text)) {
    if (JS_EXT.test(file)) {
      scanJs(file, text, report);
      // Some TS files contain browser scripts inside template strings.
      if (!violations.some((v) => v.startsWith(file + ":"))) scanText(file, text, reportLine);
    } else {
      scanText(file, text, reportLine);
    }
  }
}

if (violations.length) {
  console.error("Unverified authentication guard failed:");
  for (const violation of [...new Set(violations)]) console.error("  " + violation);
  console.error("Use Pi.authenticate and verify the access token server-side via POST /api/v1/auth/pi.");
  process.exitCode = 1;
} else {
  console.log("No unverified Pi authentication found.");
}
