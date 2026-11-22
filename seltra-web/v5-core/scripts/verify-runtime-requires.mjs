// Fails when the runtime bundle requires a package that the production node_modules does not contain.
// The bundle keeps npm packages external (esbuild `packages: "external"`), so a package that is only a
// devDependency (or only present by accident in a developer's node_modules) crashes the sandbox runtime at start.
// Run after `npm prune --omit=dev` + native staging: `node scripts/verify-runtime-requires.mjs`.
import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bundle = fs.readFileSync(path.join(root, "dist/runtime/runtime_main.js"), "utf8");
const builtins = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));
const required = new Set();
for (const match of bundle.matchAll(/require\(["']([^"'./][^"']*)["']\)/g)) {
  const specifier = match[1];
  if (builtins.has(specifier) || specifier.startsWith("node:")) continue;
  const parts = specifier.split("/");
  required.add(specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0]);
}
const missing = [...required]
  .filter((name) => !fs.existsSync(path.join(root, "node_modules", name, "package.json")))
  .sort();
console.log(JSON.stringify({ event: "runtime_requires_verified", packages: required.size, missing }));
if (missing.length) {
  console.error(`The runtime bundle requires packages that are not installed in production: ${missing.join(", ")}`);
  process.exitCode = 1;
}
