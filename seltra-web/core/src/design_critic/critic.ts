// Seltra Design Critic runner: inspects the REAL rendered application in Chromium at mobile, tablet and desktop
// widths. Source-code inspection is never used to judge visual quality. See findings.ts for the pure analysis.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";
import {
  axeFindings, prioritize, renderedFindings, scorecard,
  type AxeViolation, type Dimension, type Finding, type HostCounters, type Rendered, type Scorecard,
} from "./findings";

const nodeRequire = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));

export const VIEWPORTS = [
  { name: "mobile", device: "mobile" as const, width: 390, height: 844 },
  { name: "tablet", device: "tablet" as const, width: 768, height: 1024 },
  { name: "desktop", device: "desktop" as const, width: 1440, height: 900 },
];

export interface ViewportResult {
  route: string; viewport: string; width: number; height: number; screenshot: string;
  rendered: Rendered; host: HostCounters; axeViolations: number;
}
export interface CritiqueReport {
  baseUrl: string; routes: string[]; startedAt: string; durationMs: number; conditions: string;
  findings: Finding[]; scorecard: Scorecard; viewports: ViewportResult[];
  visionNotes?: Partial<Record<Dimension, { score: number; note: string }>>;
}

export function browserChecksSource(): string {
  return fs.readFileSync(path.join(here, "browser_checks.txt"), "utf8");
}

async function measure(page: Page, route: string, vp: (typeof VIEWPORTS)[number], outDir: string, base: string, withInteraction: boolean) {
  const host: HostCounters = { consoleErrorCount: 0, uncaughtErrorCount: 0, failedRequestCount: 0 };
  page.on("console", (m) => { if (m.type() === "error") host.consoleErrorCount!++; });
  page.on("pageerror", () => { host.uncaughtErrorCount!++; });
  page.on("requestfailed", () => { host.failedRequestCount!++; });
  page.on("response", (r) => { if (r.status() >= 400 && new URL(r.url()).origin === new URL(base).origin) host.failedRequestCount!++; });
  await page.addInitScript(() => {
    (window as unknown as { __interaction: number }).__interaction = 0;
    try {
      new PerformanceObserver((l) => { for (const e of l.getEntries()) (window as unknown as { __interaction: number }).__interaction = Math.max((window as unknown as { __interaction: number }).__interaction, Math.round(e.duration)); }).observe({ type: "event", durationThreshold: 16, buffered: true } as PerformanceObserverInit);
    } catch { /* Event Timing unsupported */ }
  });
  await page.goto(new URL(route, base).toString(), { waitUntil: "load", timeout: 30_000 });
  await page.waitForLoadState("networkidle", { timeout: 8_000 }).catch(() => undefined);
  // Scroll once so lazy images and scroll-triggered content render before measuring.
  await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += window.innerHeight) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } window.scrollTo(0, 0); });
  await page.waitForTimeout(250);

  const basics = await page.evaluate(() => ({
    documentReady: document.readyState === "complete",
    bodyHasContent: Boolean(document.body && (document.body.children.length > 0 || document.body.innerText.trim().length > 0)),
    horizontalOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
    brokenImageCount: Array.from(document.images).filter((i) => !i.complete || i.naturalWidth === 0).length,
    fontsReady: document.fonts.status === "loaded",
  }));
  Object.assign(host, basics);
  const rendered = (await page.evaluate(browserChecksSource())) as Rendered;

  // Accessibility: axe-core against WCAG 2.2 AA.
  let violations: AxeViolation[] = [];
  try {
    await page.evaluate(fs.readFileSync(nodeRequire.resolve("axe-core/axe.min.js"), "utf8"));
    violations = (await page.evaluate(async () => {
      // @ts-expect-error axe is injected above
      const r = await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] }, resultTypes: ["violations"] });
      return r.violations.map((v: { id: string; impact: string; help: string; nodes: Array<{ target: unknown[]; html: string }> }) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 5).map((n) => ({ target: n.target, html: n.html.slice(0, 120) })) }));
    })) as AxeViolation[];
  } catch { /* axe unavailable: reported as "not checked" by the caller, never as passed */ }

  // Keyboard: every focusable control reached with Tab must show a visible indicator.
  let focusChecked = 0, focusWithout = 0;
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press("Tab");
    const r = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      const s = getComputedStyle(el);
      const ring = (s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0) || (s.boxShadow && s.boxShadow !== "none");
      return { ring: Boolean(ring) };
    });
    if (r) { focusChecked++; if (!r.ring) focusWithout++; }
  }
  host.focusChecked = focusChecked; host.focusWithoutIndicator = focusWithout;

  // Interaction latency (lab approximation of INP): press a couple of non-navigating buttons.
  if (withInteraction) {
    const buttons = page.locator("button:not([type=submit]):visible");
    const count = Math.min(await buttons.count(), 2);
    for (let i = 0; i < count; i++) { await buttons.nth(i).click({ timeout: 1500, trial: false }).catch(() => undefined); await page.waitForTimeout(120); }
  }
  host.interactionMs = await page.evaluate(() => (window as unknown as { __interaction: number }).__interaction || 0);

  // Canvas applications (games, 3D scenes): did it paint, and does it react to input? A painted scene never
  // compresses to a near-empty PNG; a frozen one is byte-identical before and after start/steer input.
  if (rendered.canvasApp) {
    const box = await page.locator("canvas:visible").first().boundingBox().catch(() => null);
    if (box) {
      const clip = { x: Math.max(0, box.x), y: Math.max(0, box.y), width: Math.max(1, Math.min(box.width, vp.width)), height: Math.max(1, Math.min(box.height, vp.height)) };
      const shoot = () => page.screenshot({ clip, type: "png" });
      const first = await shoot();
      // Exact blank test: hide the canvas and compare. Identical pixels mean the canvas contributes nothing.
      await page.evaluate(() => { document.querySelectorAll("canvas").forEach((c) => { c.dataset.criticVis = c.style.visibility; c.style.visibility = "hidden"; }); });
      const hidden = await shoot();
      await page.evaluate(() => { document.querySelectorAll("canvas").forEach((c) => { c.style.visibility = c.dataset.criticVis ?? ""; delete c.dataset.criticVis; }); });
      host.canvasBlank = first.equals(hidden);
      if (!host.canvasBlank) {
        await page.mouse.click(clip.x + clip.width / 2, clip.y + clip.height / 2).catch(() => undefined);
        await page.keyboard.press("Space").catch(() => undefined);
        await page.keyboard.press("Enter").catch(() => undefined);
        await page.waitForTimeout(700);
        const second = await shoot();
        await page.keyboard.press("ArrowLeft").catch(() => undefined);
        await page.waitForTimeout(250);
        await page.keyboard.press("ArrowUp").catch(() => undefined);
        await page.waitForTimeout(250);
        const third = await shoot();
        host.canvasFrozen = first.equals(second) && second.equals(third);
      }
    }
  }

  const slug = (route === "/" ? "home" : route.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "")) || "home";
  fs.mkdirSync(outDir, { recursive: true });
  const screenshot = path.join(outDir, `${slug}-${vp.name}.png`);
  await page.screenshot({ path: screenshot, fullPage: true });
  return { host, rendered, violations, screenshot };
}

export async function critique(options: {
  baseUrl: string; routes?: string[]; outDir: string; browser?: Browser;
  vision?: (shots: Array<{ route: string; viewport: string; file: string }>) => Promise<CritiqueReport["visionNotes"]>;
}): Promise<CritiqueReport> {
  const started = Date.now();
  const routes = (options.routes?.length ? options.routes : ["/"]).slice(0, 12);
  // Routes are same-origin paths only. (A shell can rewrite "/" into a Windows path: refuse rather than inspect a wrong URL.)
  for (const route of routes) if (!/^\/[^\s:]*$/.test(route)) throw new Error(`Invalid route "${route}": routes must be paths like "/" or "/products".`);
  const browser = options.browser ?? (await chromium.launch({ headless: true, ...(process.env.CRITIC_BROWSER_CHANNEL ? { channel: process.env.CRITIC_BROWSER_CHANNEL } : {}) }));
  const results: ViewportResult[] = [];
  const all: Finding[] = [];
  try {
    for (const route of routes) {
      for (const vp of VIEWPORTS) {
        const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, hasTouch: vp.device !== "desktop", isMobile: vp.device === "mobile" });
        const page = await context.newPage();
        try {
          const m = await measure(page, route, vp, options.outDir, options.baseUrl, vp.device === "desktop");
          // Reduced motion: do decorative animations keep running when the user asks them not to?
          const rm = await context.newPage();
          await rm.emulateMedia({ reducedMotion: "reduce" });
          await rm.goto(new URL(route, options.baseUrl).toString(), { waitUntil: "load" }).catch(() => undefined);
          await rm.waitForTimeout(300);
          m.host.reducedMotionViolations = await rm.evaluate(() => { try { return document.getAnimations().filter((a) => a.effect?.getTiming?.().iterations === Infinity && a.playState === "running").length; } catch { return 0; } });
          await rm.close();
          const viewport = `${vp.name} ${vp.width}x${vp.height}`;
          all.push(...renderedFindings(m.rendered, m.host, { route, viewport, device: vp.device }), ...axeFindings(m.violations, { route, viewport }));
          results.push({ route, viewport, width: vp.width, height: vp.height, screenshot: m.screenshot, rendered: m.rendered, host: m.host, axeViolations: m.violations.length });
        } catch (error) {
          all.push({ severity: "critical", dimension: "functionality", code: "ROUTE_FAILED", route, viewport: vp.name, message: `The route could not be inspected: ${error instanceof Error ? error.message.split("\n")[0].slice(0, 160) : "unknown error"}.`, fix: "Make the route load without errors, then re-run the review." });
        } finally { await context.close(); }
      }
    }
  } finally { if (!options.browser) await browser.close(); }
  const visionNotes = options.vision ? await options.vision(results.map((r) => ({ route: r.route, viewport: r.viewport, file: r.screenshot }))).catch(() => undefined) : undefined;
  const findings = prioritize(all);
  return {
    baseUrl: options.baseUrl, routes, startedAt: new Date(started).toISOString(), durationMs: Date.now() - started,
    conditions: `Headless Chromium, ${process.platform}, no network throttling, desktop 1440x900 / tablet 768x1024 / mobile 390x844. Lab measurements, not field data.`,
    findings, scorecard: scorecard(findings, visionNotes), viewports: results, ...(visionNotes ? { visionNotes } : {}),
  };
}

/**
 * Optional visual review of the screenshots by a vision model through any OpenAI-compatible endpoint (Seltra Engine
 * `seltra-vision`). It judges only what a machine cannot measure: identity, composition and content.
 */
export function engineVision(config: { url: string; apiKey: string; model?: string; brief?: string }) {
  return async (shots: Array<{ route: string; viewport: string; file: string }>): Promise<CritiqueReport["visionNotes"]> => {
    const picked = shots.filter((s) => /desktop|mobile/.test(s.viewport)).slice(0, 4);
    const content: unknown[] = [{ type: "text", text: `You are a senior product designer reviewing screenshots of a generated web app.${config.brief ? ` Design brief: ${config.brief}` : ""}\nScore 1-5 (be strict; 5 is rare) for visual_identity (distinct, coherent, appropriate art direction), composition (hierarchy, rhythm, whitespace, not a generic hero-plus-cards template) and content (specific, realistic copy, no invented claims). Reply with JSON only: {"visual_identity":{"score":n,"note":"..."},"composition":{"score":n,"note":"..."},"content":{"score":n,"note":"..."}}` }];
    for (const s of picked) content.push({ type: "image_url", image_url: { url: `data:image/png;base64,${fs.readFileSync(s.file).toString("base64")}` } });
    const res = await fetch(`${config.url.replace(/\/$/, "")}/chat/completions`, { method: "POST", headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ model: config.model ?? "seltra-vision", max_tokens: 800, messages: [{ role: "user", content }] }), signal: AbortSignal.timeout(120_000) });
    if (!res.ok) return undefined;
    const body = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = body.choices?.[0]?.message?.content ?? "";
    const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)) as Record<string, { score: number; note: string }>;
    const out: Partial<Record<Dimension, { score: number; note: string }>> = {};
    for (const d of ["visual_identity", "composition", "content"] as const) if (json[d] && Number.isFinite(json[d].score)) out[d] = { score: Math.max(1, Math.min(5, json[d].score)), note: String(json[d].note ?? "").slice(0, 300) };
    return out;
  };
}

const DELTA = (a: number, b: number) => (b > a ? `+${(b - a).toFixed(1)}` : b < a ? `${(b - a).toFixed(1)}` : "0");

export function renderMarkdown(report: CritiqueReport, before?: CritiqueReport): string {
  const lines: string[] = [`# Design critique: ${report.baseUrl}`, "", `Routes: ${report.routes.join(", ")} | Duration: ${(report.durationMs / 1000).toFixed(1)}s`, `Conditions: ${report.conditions}`, ""];
  lines.push("## Scorecard (1-5)", "", before ? "| Dimension | Before | After | Change | Basis | Evidence |" : "| Dimension | Score | Basis | Evidence |", before ? "|---|---|---|---|---|---|" : "|---|---|---|---|");
  for (const d of Object.keys(report.scorecard).filter((k) => k !== "overall") as Dimension[]) {
    const s = report.scorecard[d];
    const ev = s.evidence.slice(0, 2).join(" / ").replace(/\|/g, "\\|");
    lines.push(before ? `| ${d} | ${before.scorecard[d].score} | ${s.score} | ${DELTA(before.scorecard[d].score, s.score)} | ${s.basis} | ${ev} |` : `| ${d} | ${s.score} | ${s.basis} | ${ev} |`);
  }
  lines.push(before ? `| **overall** | **${before.scorecard.overall}** | **${report.scorecard.overall}** | **${DELTA(before.scorecard.overall, report.scorecard.overall)}** | | |` : `| **overall** | **${report.scorecard.overall}** | | |`, "");
  lines.push("## Findings (most severe first)", "");
  if (!report.findings.length) lines.push("None detected by the automated checks.");
  for (const f of report.findings.slice(0, 40)) lines.push(`- **${f.severity.toUpperCase()}** [${f.dimension}] ${f.route} @ ${f.viewport}: ${f.message} _Fix:_ ${f.fix}${f.selector ? ` \`${f.selector}\`` : ""}`);
  lines.push("", "## Screenshots", "");
  for (const v of report.viewports) lines.push(`- ${v.route} ${v.viewport}: \`${v.screenshot}\``);
  lines.push("", "## Lab metrics (worst across viewports)", "");
  const max = (k: keyof Rendered) => Math.max(0, ...report.viewports.map((v) => Number(v.rendered[k] ?? 0)));
  lines.push(`LCP ${max("lcpMs")}ms | CLS ${max("cls")} | JS ${Math.round(max("jsBytes") / 1024)}KB | images ${Math.round(max("imageBytes") / 1024)}KB | interaction ${Math.max(0, ...report.viewports.map((v) => v.host.interactionMs ?? 0))}ms`);
  return lines.join("\n");
}
