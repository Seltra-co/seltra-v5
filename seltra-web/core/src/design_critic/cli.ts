// Usage (from seltra-web/core):
//   npx vite-node src/design_critic/cli.ts -- --url http://localhost:5173 --routes / /products --out ./critique-out
//   add --before before.json to produce before/after deltas; --vision (needs SELTRA_ENGINE_URL + SELTRA_ENGINE_API_KEY)
import fs from "node:fs";
import path from "node:path";
import { critique, engineVision, renderMarkdown, type CritiqueReport } from "./critic";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
function list(name: string): string[] {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return [];
  const out: string[] = [];
  for (const v of process.argv.slice(i + 1)) { if (v.startsWith("--")) break; out.push(v); }
  return out;
}

const url = arg("url");
if (!url) { console.error("Missing --url"); process.exit(2); }
const out = path.resolve(arg("out") ?? "critique-out");
fs.mkdirSync(out, { recursive: true });
const brief = arg("brief");
const vision = process.argv.includes("--vision") && process.env.SELTRA_ENGINE_URL && process.env.SELTRA_ENGINE_API_KEY
  ? engineVision({ url: process.env.SELTRA_ENGINE_URL, apiKey: process.env.SELTRA_ENGINE_API_KEY, brief })
  : undefined;
if (process.argv.includes("--vision") && !vision) console.error("Vision review requested but SELTRA_ENGINE_URL / SELTRA_ENGINE_API_KEY are not set: identity/composition/content stay capped at 4.");

const report = await critique({ baseUrl: url, routes: list("routes"), outDir: path.join(out, "screenshots"), vision });
const beforePath = arg("before");
const before = beforePath ? (JSON.parse(fs.readFileSync(beforePath, "utf8")) as CritiqueReport) : undefined;
const name = arg("name") ?? "critique";
fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(report, null, 2));
fs.writeFileSync(path.join(out, `${name}.md`), renderMarkdown(report, before));
const counts = Object.fromEntries(["critical", "high", "medium", "low"].map((s) => [s, report.findings.filter((f) => f.severity === s).length]));
console.log(JSON.stringify({ overall: report.scorecard.overall, counts, report: path.join(out, `${name}.md`) }));
process.exit(counts.critical ? 1 : 0);
