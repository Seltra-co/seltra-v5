import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const npmCli =
  process.env.npm_execpath ||
  path.join(
    path.dirname(process.execPath),
    "node_modules",
    "npm",
    "bin",
    "npm-cli.js",
  );
function run(args) {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
run([path.join(root, "scripts/build-runtime.mjs")]);
run([path.join(root, "scripts/web/build-gateway.mjs")]);
run([npmCli, "run", "ts"]);
run([
  path.join(root, "node_modules/vite/bin/vite.js"),
  "build",
  "--config",
  "vite.web.config.mts",
]);
