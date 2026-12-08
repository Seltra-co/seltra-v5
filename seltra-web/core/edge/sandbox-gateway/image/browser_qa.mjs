#!/usr/bin/env node
/**
 * Browser QA for a built Seltra app, run INSIDE the sandbox (which ships headless Chromium).
 *
 *   node /opt/dyad/browser_qa.mjs <appDir> [outDir]
 *
 * Serves the app's production build (`vite preview`), opens it in a real browser at a phone and a desktop size,
 * and prints one line: `QA_RESULT:{json}`. The agent runs this itself before it finishes, and the gateway runs it
 * again after the verified save so the merchant's run record carries real browser evidence.
 *
 * Nothing here is invented: every finding comes from the page that was loaded. If the browser or the preview
 * server cannot start the result is `unavailable` with the reason, never a pass.
 */
import http from "node:http";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { createRequire } from "node:module";

const appDir = process.argv[2];
const outDir = process.argv[3] || "/workspace/tmp/qa";
let PORT = Number(process.env.QA_PORT || 0);
const MAX_FINDINGS = 25;

function emit(result) {
  process.stdout.write(`QA_RESULT:${JSON.stringify(result)}\n`);
}

function unavailable(reason) {
  emit({ status: "unavailable", reason: String(reason).slice(0, 300), source: "gateway" });
  process.exit(0);
}

if (!appDir || !fs.existsSync(path.join(appDir, "package.json"))) unavailable("App directory has no package.json.");
if (!fs.existsSync(path.join(appDir, "dist"))) unavailable("The app has no production build (dist) to check.");

// The sandbox exec does not inherit the image's ENV, so playwright would look for its browser under the workspace
// cache (/workspace/.cache/ms-playwright) instead of where the image baked it. Point it at the baked folder.
if (fs.existsSync("/ms-playwright")) process.env.PLAYWRIGHT_BROWSERS_PATH = "/ms-playwright";

// Use the playwright-core that installed the baked browser (the global one). The runtime's own node_modules can carry a
// different version that expects a different Chromium build.
let chromium;
for (const base of ["/usr/local/lib/node_modules/index.js", import.meta.url]) {
  try {
    ({ chromium } = createRequire(base)("playwright-core"));
    break;
  } catch {}
}
if (!chromium) unavailable("playwright-core is not installed in this image.");

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

// What the preview server printed, so an unavailable result says why instead of only "did not start".
let serverOutput = "";
const serverTail = () => serverOutput.replace(/\x1b\[[0-9;]*m/g, "").trim().split("\n").slice(-4).join(" | ").slice(-240);
let serverExit;

function waitForPort(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (serverExit !== undefined) {
        reject(new Error(`Preview server exited (${serverExit}): ${serverTail() || "no output"}`));
        return;
      }
      const socket = net.connect(port, "127.0.0.1");
      socket.once("connect", () => {
        socket.destroy();
        resolve();
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() > deadline) reject(new Error(`Preview server did not start in ${Math.round(timeoutMs / 1000)}s: ${serverTail() || "no output"}`));
        else setTimeout(attempt, 300);
      });
    };
    attempt();
  });
}

const findings = [];
const add = (severity, code, message, viewport) => {
  if (findings.length < MAX_FINDINGS) findings.push({ severity, code, message: String(message).slice(0, 240), ...(viewport ? { viewport } : {}) });
};

if (!PORT) PORT = await freePort();
// Serve the production build with a small in-process static server (single-page fallback to index.html). `vite preview`
// is not used: Vite refuses to start a second command while the sandbox's own dev server holds the project, which made
// QA report "unavailable" on a healthy build.
const distDir = path.join(appDir, "dist");
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".txt": "text/plain", ".map": "application/json", ".mp4": "video/mp4", ".webm": "video/webm" };
const server = http.createServer((request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url || "/", "http://127.0.0.1").pathname);
    let file = path.join(distDir, pathname);
    if (!file.startsWith(distDir)) { response.writeHead(403).end(); return; }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.extname(pathname) ? "" : path.join(distDir, "index.html");
    if (!file || !fs.existsSync(file)) { response.writeHead(404).end("Not found"); return; }
    response.writeHead(200, { "content-type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream" });
    fs.createReadStream(file).pipe(response);
  } catch (error) {
    response.writeHead(500).end(String(error?.message || error));
  }
});
server.on("error", (error) => unavailable(`Preview server could not start: ${error.message}`));
server.listen(PORT, "127.0.0.1");
const stopServer = () => { try { server.close(); } catch {} };
process.on("exit", stopServer);

const origin = `http://127.0.0.1:${PORT}`;

// Scrolls the page top to bottom so lazy-loaded images request and decode before they are measured.
async function scrollThrough(page) {
  await page.evaluate(async () => {
    const step = Math.max(300, Math.floor(window.innerHeight * 0.8));
    for (let y = 0; y < document.body.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(500);
}

function inspectPage() {
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
  };
  const images = [...document.images].filter(visible);
  const broken = images.filter((img) => img.complete && img.naturalWidth === 0).map((img) => img.currentSrc || img.src);
  const bySource = new Map();
  for (const img of images) {
    const rect = img.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 120) continue; // icons and logos may legitimately repeat
    const key = (img.currentSrc || img.src || "").split("?")[0];
    if (!key || key.startsWith("data:")) continue;
    bySource.set(key, (bySource.get(key) || 0) + 1);
  }
  const duplicates = [...bySource.entries()].filter(([, count]) => count > 1).map(([src, count]) => ({ src: src.split("/").slice(-1)[0], count }));
  const missingAlt = images.filter((img) => !img.hasAttribute("alt")).length;
  const text = (document.body?.innerText || "").trim();
  const h1 = [...document.querySelectorAll("h1")].filter(visible);
  const links = [...new Set([...document.querySelectorAll("a[href^='/']")].map((a) => a.getAttribute("href")).filter((href) => href && !href.startsWith("//") && !href.includes("#") && href.length < 80))];
  return {
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    broken,
    duplicates,
    missingAlt,
    textLength: text.length,
    hasCanvas: !!document.querySelector("canvas"),
    h1Count: h1.length,
    h1Text: h1[0]?.textContent?.trim().slice(0, 80) || "",
    title: document.title,
    links,
    notFound: /\b(404|page not found)\b/i.test(h1[0]?.textContent || ""),
  };
}

const summary = { viewports: [], routes: [] };
let screenshotPath;
let screenshotBytes = 0;
let browser;
try {
  await waitForPort(PORT, 60_000);
  fs.mkdirSync(outDir, { recursive: true });
  browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });

  const consoleErrors = [];
  const failedRequests = [];

  for (const viewport of [
    { name: "mobile", width: 390, height: 844 },
    { name: "desktop", width: 1440, height: 900 },
  ]) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(`${viewport.name}: ${message.text().slice(0, 200)}`);
    });
    page.on("pageerror", (error) => consoleErrors.push(`${viewport.name}: ${String(error.message).slice(0, 200)}`));
    page.on("response", (response) => {
      if (response.status() >= 400 && response.url().startsWith(origin)) failedRequests.push(`${response.status()} ${response.url().replace(origin, "")}`.slice(0, 200));
    });
    page.on("requestfailed", (request) => {
      if (request.url().startsWith(origin)) failedRequests.push(`failed ${request.url().replace(origin, "")}`.slice(0, 200));
    });

    await page.goto(`${origin}/`, { waitUntil: "load", timeout: 30_000 });
    await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => {});
    await scrollThrough(page);
    const info = await page.evaluate(inspectPage);
    summary.viewports.push({ name: viewport.name, h1: info.h1Text, title: info.title, overflowPx: Math.max(0, info.overflow), images: info.duplicates.length });

    if (info.textLength < 20 && !info.hasCanvas) add("high", "blank_page", "The page rendered no visible content.", viewport.name);
    if (info.overflow > 1) add("high", "horizontal_overflow", `The page scrolls sideways by ${info.overflow}px.`, viewport.name);
    if (info.broken.length) add("high", "broken_images", `${info.broken.length} image(s) failed to load: ${info.broken.slice(0, 3).map((s) => s.split("/").slice(-1)[0]).join(", ")}`, viewport.name);
    if (info.duplicates.length) add("medium", "duplicate_images", `The same photo is used more than once: ${info.duplicates.slice(0, 4).map((d) => `${d.src} x${d.count}`).join(", ")}. Give each product its own image.`, viewport.name);
    if (info.missingAlt) add("low", "missing_alt", `${info.missingAlt} image(s) have no alt attribute.`, viewport.name);
    if (viewport.name === "desktop") {
      if (info.h1Count !== 1 && !info.hasCanvas) add("low", "h1_count", `The home page has ${info.h1Count} visible h1 headings (expected 1).`, viewport.name);
      if (!info.title || /vite|react app|seltra app|dyad/i.test(info.title)) add("medium", "default_title", `The page title is a default ("${info.title}").`);
    }

    if (viewport.name === "desktop") {
      // Kept for comparing the page with an imported design; the top 2400px covers the first screens.
      const height = await page.evaluate(() => Math.min(2400, Math.max(900, document.documentElement.scrollHeight)));
      await page.evaluate(() => window.scrollTo(0, 0));
      await page
        .screenshot({ path: path.join(outDir, "desktop-home.jpg"), type: "jpeg", quality: 60, fullPage: true, clip: { x: 0, y: 0, width: viewport.width, height } })
        .catch(() => {});
    }

    if (viewport.name === "mobile") {
      screenshotPath = path.join(outDir, "mobile-home.png");
      const buffer = await page.screenshot({ path: screenshotPath, fullPage: false });
      screenshotBytes = buffer.length;
      // Route smoke: follow a few internal links, check each one renders and is not a not-found page.
      for (const href of info.links.slice(0, 5)) {
        try {
          const response = await page.goto(`${origin}${href}`, { waitUntil: "load", timeout: 20_000 });
          await page.waitForLoadState("networkidle", { timeout: 5_000 }).catch(() => {});
          const routeInfo = await page.evaluate(inspectPage);
          const ok = (response?.status() ?? 200) < 400 && routeInfo.textLength >= 20 && !routeInfo.notFound;
          summary.routes.push({ href, ok });
          if (!ok) add("high", "route_broken", `The page ${href} renders blank or as not found.`, "mobile");
          if (routeInfo.overflow > 1) add("high", "horizontal_overflow", `${href} scrolls sideways by ${routeInfo.overflow}px.`, "mobile");
          if (routeInfo.broken.length) add("high", "broken_images", `${href}: ${routeInfo.broken.length} image(s) failed to load.`, "mobile");
        } catch (error) {
          summary.routes.push({ href, ok: false });
          add("high", "route_error", `${href} could not be opened: ${String(error.message).slice(0, 120)}`, "mobile");
        }
      }
    }
    await context.close();
  }

  const uniqueErrors = [...new Set(consoleErrors)].slice(0, 10);
  const uniqueFailed = [...new Set(failedRequests)].slice(0, 10);
  for (const error of uniqueErrors) add("high", "console_error", error);
  for (const failed of uniqueFailed) add("high", "request_failed", failed);

  emit({
    status: findings.length === 0 ? "passed" : "issues",
    source: "gateway",
    consoleErrors: uniqueErrors,
    failedRequests: uniqueFailed,
    screenshotPath,
    screenshotBytes,
    findings,
    summary,
  });
} catch (error) {
  emit({ status: "unavailable", reason: `Browser QA could not run: ${String(error?.message ?? error).slice(0, 220)}`, source: "gateway" });
} finally {
  try {
    await browser?.close();
  } catch {}
  stopServer();
  process.exit(0);
}
