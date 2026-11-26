// Drives REAL Chromium against local pages: a deliberately flawed page and a fixed one.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright-core";
import { critique, renderMarkdown } from "./critic";
import { critiqueRepairLoop } from "./findings";

const BAD = `<!doctype html><html><head><style>
body{font-family:Arial;margin:0} .wide{width:1800px;height:20px;background:#eee}
.card-row{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;padding:16px} .card{height:120px;background:#f4f4f4}
.low{color:#cccccc;background:#fff;font-size:10px} .stack{position:relative;height:60px} .stack span{position:absolute;left:0;top:0}
nav a{margin:2px;font-size:11px} .pulse{animation:p 1s infinite} @keyframes p{50%{opacity:.4}}
</style></head><body>
<nav><a href="#a">One</a><a href="#b">Two</a><a href="#c">Three</a><a href="#d">Four</a><a href="#e">Five</a><a href="#f">Six</a></nav>
<h1>Welcome</h1><h4>Skipped heading</h4>
<div class="wide"></div>
<p class="low">Trusted by 10,000+ customers. Rated 4.9/5 by everyone.</p>
<img src="/missing.png"><img src="/missing.png"><img src="/missing.png">
<form><input type="text" name="email"><button>x</button></form>
<div class="stack"><span>First overlapping line of text</span><span>Second overlapping line of text</span></div>
<section class="card-row"><div class="card">a</div><div class="card">b</div><div class="card">c</div></section>
<section class="card-row"><div class="card">a</div><div class="card">b</div><div class="card">c</div></section>
<section class="card-row"><div class="card">a</div><div class="card">b</div><div class="card">c</div></section>
<div class="pulse" style="width:20px;height:20px;background:#333"></div>
</body></html>`;

const GOOD = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Studio Oru</title><style>
*{box-sizing:border-box} body{font-family:Georgia,serif;margin:0;color:#1a1a1a;background:#fff;line-height:1.6}
header,main,footer{max-width:960px;margin:0 auto;padding:16px} nav{display:flex;gap:8px;flex-wrap:wrap} nav a,button{min-height:44px;min-width:44px;padding:10px 14px;font-size:16px;color:#0b4a8f}
a:focus-visible,button:focus-visible,input:focus-visible{outline:3px solid #0b4a8f;outline-offset:2px} h1{font-size:2rem} p{max-width:65ch;font-size:1.05rem}
.split{display:grid;grid-template-columns:1.4fr 1fr;gap:24px} @media(max-width:600px){.split{grid-template-columns:1fr}} img{max-width:100%;height:auto}
label{display:block;margin:12px 0 4px} input{min-height:44px;width:100%;max-width:320px;padding:8px;font-size:16px}
</style></head><body><header><nav aria-label="Primary"><a href="#about">About</a><a href="#work">Work</a><a href="#contact">Contact</a></nav></header>
<main><h1>Handmade ceramics from Accra</h1><div class="split"><p>Small-batch bowls and mugs, glazed by hand. Order a piece or visit the studio on Saturdays.</p>
<img alt="A speckled stoneware bowl on a wooden table" width="320" height="200" src="data:image/svg+xml;utf8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='320' height='200'%3E%3Crect width='320' height='200' fill='%23d9c7b0'/%3E%3C/svg%3E"></div>
<h2 id="contact">Get in touch</h2><form><label for="e">Email address</label><input id="e" type="email" name="email"><button type="submit">Send</button></form></main>
<footer><p>&copy; Studio Oru</p></footer></body></html>`;


// Canvas applications (games, 3D scenes) are judged as applications, not documents.
const GAME_HEAD = (extra: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Neon Dash</title><style>html,body{margin:0;height:100%;background:#0b1020;overflow:hidden}canvas{display:block;width:100vw;height:100vh;${extra}}</style></head><body>`;
const PAINT = `const c=document.getElementById('c');const x=c.getContext('2d');function size(){c.width=innerWidth;c.height=innerHeight}size();addEventListener('resize',size);let t=0,lane=0;addEventListener('keydown',e=>{if(e.key==='ArrowLeft')lane--;if(e.key==='ArrowRight')lane++;});
function draw(){x.fillStyle='#0b1020';x.fillRect(0,0,c.width,c.height);for(let i=0;i<300;i++){x.fillStyle='hsl('+((i*37+t*3)%360)+',80%,55%)';x.fillRect((i*97+t*5)%c.width,(i*53)%c.height,40,12)}x.fillStyle='#fff';x.fillRect(c.width/2+lane*60-15,c.height-120,30,60)}`;
const GAME_OK = `${GAME_HEAD("touch-action:none")}<main><canvas id="c" role="application" aria-label="Neon Dash game. Use arrow keys or swipe to steer."></canvas></main><script>${PAINT}(function f(){t+=1;draw();requestAnimationFrame(f)})();</script></body></html>`;
const GAME_BLANK = `${GAME_HEAD("")}<canvas id="c"></canvas></body></html>`;
const GAME_FROZEN = `${GAME_HEAD("touch-action:none")}<main><canvas id="c" role="application" aria-label="Neon Dash game"></canvas></main><script>${PAINT}draw();</script></body></html>`;

describe("design critic (real browser)", () => {
  let server: http.Server; let base = ""; let page = BAD; let browser: Browser; let out = "";
  beforeAll(async () => {
    out = fs.mkdtempSync(path.join(os.tmpdir(), "critic-"));
    server = http.createServer((req, res) => {
      if (req.url === "/missing.png") { res.statusCode = 404; res.end(); return; }
      res.setHeader("content-type", "text/html"); res.end(page);
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    browser = await chromium.launch({ headless: true });
  }, 60_000);
  afterAll(async () => { await browser?.close(); server?.close(); });

  it("finds the real defects on a flawed page, across three viewports, with screenshots", async () => {
    page = BAD;
    const report = await critique({ baseUrl: base, outDir: path.join(out, "bad"), browser });
    const codes = new Set(report.findings.map((f) => f.code));
    for (const expected of ["HORIZONTAL_OVERFLOW", "BROKEN_IMAGES", "INPUT_NO_LABEL", "NO_LANG", "NO_TITLE", "NO_VIEWPORT", "TEXT_COLLISION", "REPETITIVE_LAYOUT", "UNVERIFIED_CLAIMS", "HEADING_ORDER", "REPEATED_IMAGE"]) expect(codes, expected).toContain(expected);
    expect([...codes].some((c) => c.startsWith("AXE_COLOR_CONTRAST"))).toBe(true);
    expect(report.findings[0].severity).toBe("critical");
    expect(report.viewports.map((v) => v.viewport.split(" ")[0])).toEqual(["mobile", "tablet", "desktop"]);
    for (const v of report.viewports) expect(fs.statSync(v.screenshot).size).toBeGreaterThan(1000);
    expect(report.scorecard.overall).toBeLessThan(3.6);
    expect(renderMarkdown(report)).toContain("## Scorecard");
  }, 120_000);

  it("a well-built page has no critical or high findings and scores high on measured dimensions", async () => {
    page = GOOD;
    const report = await critique({ baseUrl: base, outDir: path.join(out, "good"), browser });
    const blocking = report.findings.filter((f) => f.severity === "critical" || f.severity === "high");
    expect(blocking.map((f) => `${f.code}@${f.viewport}`)).toEqual([]);
    expect(report.scorecard.accessibility.score).toBeGreaterThanOrEqual(4);
    expect(report.scorecard.responsive.score).toBeGreaterThanOrEqual(4.5);
    expect(report.scorecard.visual_identity.basis).toBe("automated-only"); // honest: not visually reviewed
  }, 120_000);

  it("judges a full-screen canvas game as an application: no page-template noise, real canvas checks", async () => {
    page = GAME_OK;
    const ok = await critique({ baseUrl: base, outDir: path.join(out, "game-ok"), browser });
    const okCodes = ok.findings.map((f) => f.code);
    expect(ok.viewports.every((v) => v.rendered.canvasApp === true)).toBe(true);
    expect(okCodes.filter((c) => c.startsWith("CANVAS_") || ["REPETITIVE_LAYOUT", "MOBILE_NAV", "UNVERIFIED_CLAIMS", "LONG_LINES"].includes(c))).toEqual([]);
    expect(ok.findings.filter((f) => f.severity === "critical" || f.severity === "high").map((f) => `${f.code}@${f.viewport}`)).toEqual([]);

    page = GAME_BLANK;
    const blank = await critique({ baseUrl: base, outDir: path.join(out, "game-blank"), browser });
    const blankCodes = new Set(blank.findings.map((f) => f.code));
    for (const expected of ["CANVAS_BLANK", "CANVAS_NO_NAME", "CANVAS_NO_TOUCH_ACTION"]) expect(blankCodes, expected).toContain(expected);
    expect(blank.findings.find((f) => f.code === "CANVAS_BLANK")?.severity).toBe("critical");

    page = GAME_FROZEN;
    const frozen = await critique({ baseUrl: base, outDir: path.join(out, "game-frozen"), browser });
    expect(frozen.findings.find((f) => f.code === "CANVAS_FROZEN")?.severity).toBe("high");
    expect(frozen.findings.map((f) => f.code)).not.toContain("CANVAS_BLANK");
  }, 240_000);

  it("the bounded loop turns the flawed page into the fixed one and records before/after", async () => {
    page = BAD;
    const result = await critiqueRepairLoop({
      critique: () => critique({ baseUrl: base, outDir: path.join(out, "loop"), browser }),
      repair: async (brief) => { expect(brief).toContain("Do not change the brand direction"); page = GOOD; },
      maxIterations: 3,
    });
    expect(result.outcome).toBe("passed");
    expect(result.iterations.length).toBe(2);
    expect(result.after.scorecard.overall).toBeGreaterThan(result.before.scorecard.overall);
    const md = renderMarkdown(result.after, result.before);
    expect(md).toContain("| Dimension | Before | After | Change |");
  }, 240_000);
});
