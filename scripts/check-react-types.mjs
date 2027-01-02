#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const packages = ["@types/react", "@types/react-dom"];
let failed = false;

for (const name of packages) {
  try {
    const output = execFileSync(
      "pnpm",
      ["--recursive", "--include-workspace-root", "why", name, "--json", "--depth", "Infinity"],
      { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] },
    );
    const results = JSON.parse(output);
    if (!Array.isArray(results)) throw new Error("Unexpected JSON output from pnpm why");
    const versions = new Set();
    for (const item of results) {
      if (item.name !== name) continue;
      if (typeof item.version !== "string" || !item.version) {
        throw new Error("Missing version in pnpm why output");
      }
      versions.add(item.version);
    }
    const list = [...versions].sort();
    if (list.length !== 1) {
      failed = true;
      if (list.length === 0) {
        console.error("Could not find any installed version of " + name + ".");
      } else {
        console.error(
          "Expected a single version of " + name + " across the workspace, found " + list.length + ": " + list.join(", ") + ". " +
          "Check the overrides in pnpm-workspace.yaml.",
        );
      }
    } else {
      console.log(name + ": " + list[0]);
    }
  } catch (error) {
    failed = true;
    console.error("Failed to check " + name + ": " + error.message);
  }
}

process.exitCode = failed ? 1 : 0;
