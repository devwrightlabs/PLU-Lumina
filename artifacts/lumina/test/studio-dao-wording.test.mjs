import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(new URL("../../../lib/studio-core/package.json", import.meta.url));
require("tsx/cjs");
const root = fileURLToPath(new URL("../../../", import.meta.url));
const { PIONEER_QUICK_STARTS } = require(path.join(root, "artifacts/lumina/src/lib/studioQuickStarts.ts"));
const { STARTER_TEMPLATES } = require(path.join(root, "lib/studio-core/src/templates.ts"));

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(?:[cm]?[jt]sx?|json|css|html)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [full] : [];
  });
}

// DAO wording is allowed only once the generated contract contains governance logic.
test("Studio and template copy do not mention DAO without governance logic", () => {
  const forbidden = /\bDAO\b/;
  for (const template of [...PIONEER_QUICK_STARTS, ...STARTER_TEMPLATES]) {
    for (const copy of [template.name, template.blurb, template.label, template.description, template.token?.issuerName, template.token?.description]) {
      if (typeof copy === "string") assert.doesNotMatch(copy, forbidden, template.id + ": " + copy);
    }
  }
  const files = [
    ...sourceFiles(path.join(root, "artifacts/lumina/src")),
    ...sourceFiles(path.join(root, "lib/studio-core/src")),
  ];
  assert.ok(files.includes(path.join(root, "artifacts/lumina/src/pages/studio.tsx")));
  for (const file of files) {
    assert.doesNotMatch(fs.readFileSync(file, "utf8"), forbidden, path.relative(root, file));
  }
  assert.equal(STARTER_TEMPLATES.find((template) => template.id === "dao")?.name, "Members Club");
});
