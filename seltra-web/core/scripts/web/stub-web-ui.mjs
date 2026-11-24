// Writes a placeholder dist-web/index.html for deployments that serve no builder UI.
//
// In production the Seltra frontend is the only UI. It talks to this gateway's API, event socket and
// preview hosts; nothing loads the gateway's own web app. The gateway still expects dist-web/index.html
// to exist when it starts, and producing the real one (vite build) needs about 3 GB of memory and
// several minutes, so the Render build writes this placeholder instead.
//
// WEB_DIST_DIR overrides the output directory (the gateway reads the same variable).
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const out = path.resolve(process.env.WEB_DIST_DIR || path.join(root, "dist-web"));

const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="robots" content="noindex" />
    <title>Seltra Core</title>
  </head>
  <body>
    <p>Seltra Core is running. This service has no web interface.</p>
  </body>
</html>
`;

await fs.mkdir(out, { recursive: true });
await fs.writeFile(path.join(out, "index.html"), html, "utf8");
console.log(`Wrote ${path.join(out, "index.html")} (no builder UI in this deployment).`);
