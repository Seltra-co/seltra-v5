// Seltra Design Critic: turns measurements from the rendered page into prioritized, actionable findings, a scorecard
// with evidence, a bounded repair brief, and a stop-safe critique/repair loop. Pure functions: no browser, no I/O.

export type Severity = "critical" | "high" | "medium" | "low";
export const SEVERITY_ORDER: Severity[] = ["critical", "high", "medium", "low"];
const WEIGHT: Record<Severity, number> = { critical: 8, high: 4, medium: 2, low: 0.5 };

export const DIMENSIONS = [
  "visual_identity",
  "composition",
  "typography",
  "color",
  "components",
  "responsive",
  "accessibility",
  "content",
  "functionality",
  "performance",
] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export interface Finding {
  severity: Severity;
  dimension: Dimension;
  code: string;
  route: string;
  viewport: string;
  message: string;
  fix: string;
  selector?: string;
}

/** Numbers/booleans collected by browser_checks.js plus the host's own counters. Every field is optional on purpose. */
export interface Rendered {
  lang?: string; title?: string; hasViewportMeta?: boolean; h1Count?: number; headingOrderIssues?: number;
  landmarks?: { main?: boolean; nav?: boolean; header?: boolean; footer?: boolean };
  imagesMissingAlt?: number; imagesNoDimensions?: number; imagesOversized?: number; duplicateImageMax?: number; belowFoldImagesNotLazy?: number;
  inputsWithoutLabel?: number; buttonsWithoutName?: number; linksWithoutName?: number;
  interactiveCount?: number; tinyTargets?: number; smallTargets?: number;
  smallTextCount?: number; longestLine?: number; fontFamilyCount?: number;
  textOverlapCount?: number; textOverlapSample?: string;
  sectionCount?: number; repeatedSectionLayouts?: number;
  navLinks?: number; hasMenuButton?: boolean;
  infiniteAnimations?: number; fabricatedClaims?: number;
  /** A full-viewport <canvas> (game, 3D scene, drawing tool): judged as an application, not a document. */
  canvasApp?: boolean; canvasCoverage?: number; canvasBackingRatio?: number; canvasTouchActionNone?: boolean; canvasLabeled?: boolean; viewportZoomLocked?: boolean;
  cls?: number; lcpMs?: number; longTasks?: number; longTaskMs?: number;
  jsBytes?: number; imageBytes?: number; requestCount?: number;
}

export interface HostCounters {
  horizontalOverflow?: boolean; brokenImageCount?: number; consoleErrorCount?: number; uncaughtErrorCount?: number;
  failedRequestCount?: number; documentReady?: boolean; bodyHasContent?: boolean; fontsReady?: boolean;
  /** Elements that received keyboard focus with no visible indicator (measured by the standalone critic). */
  focusWithoutIndicator?: number; focusChecked?: number;
  /** Largest interaction latency seen while exercising the page (lab approximation of INP). */
  interactionMs?: number;
  /** Seltra's own `prefers-reduced-motion` check result (running infinite animations under the preference). */
  reducedMotionViolations?: number;
  /** Canvas applications: the canvas painted nothing, or never changed after input (measured by the standalone critic). */
  canvasBlank?: boolean; canvasFrozen?: boolean;
}

export interface AxeViolation { id: string; impact?: string | null; help: string; nodes: Array<{ target?: unknown[]; html?: string }> }

export const BUDGETS = { lcpMs: 2500, cls: 0.1, inpMs: 200, jsBytes: 350_000, imageBytes: 2_000_000, longTaskMs: 300 };

const kb = (n: number) => `${Math.round(n / 1024)}KB`;

/** A canvas application ships an engine (Three.js alone is ~600KB parsed) and does heavy one-time setup. */
const CANVAS_BUDGET_FACTOR = { jsBytes: 3, longTaskMs: 4 };

export function renderedFindings(r: Rendered, host: HostCounters, ctx: { route: string; viewport: string; device: "mobile" | "tablet" | "desktop" }): Finding[] {
  const out: Finding[] = [];
  const add = (severity: Severity, dimension: Dimension, code: string, message: string, fix: string, selector?: string) =>
    out.push({ severity, dimension, code, route: ctx.route, viewport: ctx.viewport, message, fix, ...(selector ? { selector } : {}) });
  const n = (v: number | undefined) => v ?? 0;
  const app = r.canvasApp === true;
  const jsBudget = BUDGETS.jsBytes * (app ? CANVAS_BUDGET_FACTOR.jsBytes : 1);
  const longTaskBudget = BUDGETS.longTaskMs * (app ? CANVAS_BUDGET_FACTOR.longTaskMs : 1);

  // Functionality / stability
  if (host.documentReady === false) add("critical", "functionality", "DOC_NOT_READY", "The document never finished loading.", "Find the blocking script or request and fix it; the page must reach a ready state.");
  if (host.bodyHasContent === false) add("critical", "functionality", "EMPTY_PAGE", "The page rendered nothing.", "Fix the runtime error or routing problem that leaves the page blank.");
  if (n(host.uncaughtErrorCount) > 0) add("high", "functionality", "UNCAUGHT_ERRORS", `${host.uncaughtErrorCount} uncaught browser error(s).`, "Fix the thrown exceptions shown in the console; guard against undefined data.");
  if (n(host.brokenImageCount) > 0) add("high", "functionality", "BROKEN_IMAGES", `${host.brokenImageCount} image(s) failed to load.`, "Point images at real files (public/ or a valid URL) and give each a fallback.");
  if (n(host.consoleErrorCount) > 0) add("medium", "functionality", "CONSOLE_ERRORS", `${host.consoleErrorCount} console error(s).`, "Resolve the logged errors (failed fetches, React key/prop warnings, missing assets).");
  if (n(host.failedRequestCount) > 0) add("medium", "functionality", "FAILED_REQUESTS", `${host.failedRequestCount} request(s) failed.`, "Fix or remove requests to missing endpoints and assets.");
  if (host.fontsReady === false) add("low", "typography", "FONTS_NOT_READY", "Web fonts had not loaded at capture time.", "Preload the primary font and use font-display: swap.");

  // Canvas applications (games, 3D scenes): what matters is that it paints, responds, works by touch and has a name.
  if (app) {
    if (host.canvasBlank) add("critical", "functionality", "CANVAS_BLANK", "The full-screen canvas painted nothing.", "Fix the renderer setup (context creation, resize, camera and lights) and handle a missing WebGL context with a visible message.");
    else if (host.canvasFrozen) add("high", "functionality", "CANVAS_FROZEN", "The canvas never changed after Space/Enter/click and arrow-key input.", "Start the game loop on first input, drive it with requestAnimationFrame, and make sure start and control handlers are attached to the window.");
    if (ctx.device !== "desktop" && !r.canvasTouchActionNone) add("medium", "responsive", "CANVAS_NO_TOUCH_ACTION", "The canvas does not set touch-action: none, so swipes scroll or zoom the page instead of steering the game.", "Set touch-action: none on the canvas (and its wrapper), and prevent default on touchmove.");
    if (n(r.canvasBackingRatio) > 2.5) add("medium", "performance", "CANVAS_DPR_UNBOUNDED", `The canvas backing store is ${r.canvasBackingRatio}x its display size.`, "Cap the pixel ratio (Math.min(devicePixelRatio, 2), or 1.5 on mobile) to keep frame rate steady.");
    if (!r.canvasLabeled) add("medium", "accessibility", "CANVAS_NO_NAME", "The game canvas has no accessible name or instructions.", 'Give the canvas role="img" or role="application" with an aria-label that names the game, and show the controls in text.');
    if (r.viewportZoomLocked) add("low", "accessibility", "ZOOM_LOCKED", "The viewport meta disables pinch zoom.", "Prefer touch-action: none on the canvas instead of locking zoom for the whole page.");
  }

  // Responsive / composition
  if (host.horizontalOverflow) add(ctx.device === "mobile" ? "critical" : "high", "responsive", "HORIZONTAL_OVERFLOW", `The page scrolls sideways at ${ctx.viewport}.`, "Constrain widths (max-w-full, min-w-0), wrap long text, and make wide tables or images shrink or scroll inside their own container.");
  if (n(r.textOverlapCount) > 0) add(n(r.textOverlapCount) > 2 ? "high" : "medium", "composition", "TEXT_COLLISION", `${r.textOverlapCount} text block(s) overlap another${r.textOverlapSample ? ` (e.g. "${r.textOverlapSample}")` : ""}.`, "Remove absolute positioning that stacks text, add spacing, and keep decorative layers out of text areas.");
  if (!app && n(r.repeatedSectionLayouts) >= 3) add("medium", "composition", "REPETITIVE_LAYOUT", `${r.repeatedSectionLayouts} sections use the same card-grid shape.`, "Vary composition: use one editorial, split or full-bleed section instead of another row of identical cards.");
  if (!app && ctx.device === "mobile" && n(r.navLinks) > 4 && !r.hasMenuButton) add("high", "responsive", "MOBILE_NAV", `${r.navLinks} navigation links are all shown on a phone with no menu control.`, "Collapse navigation behind an accessible menu button (aria-expanded) on small screens.");

  // Typography
  if (n(r.smallTextCount) > 0) add(n(r.smallTextCount) > 5 ? "medium" : "low", "typography", "TINY_TEXT", `${r.smallTextCount} text element(s) are smaller than 12px.`, "Use at least 12px for labels and 16px for body copy; avoid tiny low-contrast captions.");
  if (!app && n(r.longestLine) > 95) add("low", "typography", "LONG_LINES", `Paragraph lines reach about ${r.longestLine} characters.`, "Limit reading width to about 65-75 characters (max-w-prose).");
  if (n(r.fontFamilyCount) > 3) add("low", "visual_identity", "TOO_MANY_FONTS", `${r.fontFamilyCount} different font families are in use.`, "Use one display and one body family; derive hierarchy from size and weight.");

  // Accessibility
  if (!r.lang) add("medium", "accessibility", "NO_LANG", "The <html> element has no lang attribute.", 'Set <html lang="en"> (or the app language).');
  if (!r.title) add("medium", "accessibility", "NO_TITLE", "The page has no title.", "Give every route a unique, descriptive <title>.");
  if (r.hasViewportMeta === false) add("high", "responsive", "NO_VIEWPORT", "There is no viewport meta tag.", 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.');
  if (r.landmarks && !r.landmarks.main) add(app ? "low" : "medium", "accessibility", "NO_MAIN", "There is no <main> landmark.", "Wrap the page's primary content in <main>.");
  if (n(r.h1Count) === 0) add(app ? "low" : "medium", "accessibility", "NO_H1", "The page has no visible <h1>.", "Add one descriptive <h1> per page.");
  else if (n(r.h1Count) > 1) add("low", "accessibility", "MULTIPLE_H1", `${r.h1Count} <h1> elements.`, "Keep a single <h1> and nest the rest.");
  if (n(r.headingOrderIssues) > 0) add("low", "accessibility", "HEADING_ORDER", `${r.headingOrderIssues} heading level(s) are skipped.`, "Do not skip heading levels (h2 then h4).");
  if (n(r.imagesMissingAlt) > 0) add("medium", "accessibility", "IMG_NO_ALT", `${r.imagesMissingAlt} image(s) have no alt attribute.`, 'Add meaningful alt text, or alt="" for decorative images.');
  if (n(r.inputsWithoutLabel) > 0) add("high", "accessibility", "INPUT_NO_LABEL", `${r.inputsWithoutLabel} form field(s) have no accessible label.`, "Associate a <label> (or aria-label) with every input.");
  if (n(r.buttonsWithoutName) + n(r.linksWithoutName) > 0) add("high", "accessibility", "NO_ACCESSIBLE_NAME", `${n(r.buttonsWithoutName)} button(s) and ${n(r.linksWithoutName)} link(s) have no accessible name.`, "Add visible text or aria-label to icon-only controls.");
  if (n(host.focusWithoutIndicator) > 0) add(n(host.focusWithoutIndicator) > 2 ? "high" : "medium", "accessibility", "NO_FOCUS_INDICATOR", `${host.focusWithoutIndicator} of ${host.focusChecked ?? "?"} keyboard-focusable controls show no visible focus indicator.`, "Add a clear :focus-visible outline (2px, 3:1 contrast) to all interactive elements.");
  if (n(r.infiniteAnimations) > 0 && n(host.reducedMotionViolations) > 0) add("medium", "accessibility", "REDUCED_MOTION", `${host.reducedMotionViolations} infinite animation(s) keep running when the user prefers reduced motion.`, "Wrap decorative animation in @media (prefers-reduced-motion: no-preference).");

  // Components / touch
  if (n(r.tinyTargets) > 0) add(ctx.device === "mobile" ? "high" : "medium", "components", "TINY_TARGETS", `${r.tinyTargets} interactive element(s) are smaller than 24x24px.`, "Make tap targets at least 44x44px on touch screens (24px is the WCAG 2.2 minimum).");
  else if (ctx.device === "mobile" && n(r.smallTargets) >= 3) add("low", "components", "SMALL_TARGETS", `${r.smallTargets} interactive element(s) are under 44px on mobile.`, "Increase padding so touch targets reach 44px.");

  // Content
  if (!app && n(r.fabricatedClaims) > 0) add("medium", "content", "UNVERIFIED_CLAIMS", `${r.fabricatedClaims} phrase(s) look like customer counts, ratings or "trusted by" claims.`, "Remove invented social proof, or label it clearly as sample content.");
  if (n(r.duplicateImageMax) >= 3) add("medium", "content", "REPEATED_IMAGE", `The same image appears ${r.duplicateImageMax} times.`, "Use distinct imagery per product or section.");

  // Performance (lab measurements: indicative, not field data)
  if (n(r.lcpMs) > BUDGETS.lcpMs * 1.6) add("high", "performance", "LCP_SLOW", `Largest Contentful Paint is ${r.lcpMs}ms (budget ${BUDGETS.lcpMs}ms).`, "Prioritize the hero image (fetchpriority=high, correct size, modern format) and defer non-critical scripts.");
  else if (n(r.lcpMs) > BUDGETS.lcpMs) add("medium", "performance", "LCP_SLOW", `Largest Contentful Paint is ${r.lcpMs}ms (budget ${BUDGETS.lcpMs}ms).`, "Optimize the hero asset and reduce render-blocking resources.");
  if (n(r.cls) > BUDGETS.cls * 2.5) add("high", "performance", "CLS_HIGH", `Cumulative Layout Shift is ${r.cls} (budget ${BUDGETS.cls}).`, "Reserve space for images, embeds and late-loading content (width/height or aspect-ratio).");
  else if (n(r.cls) > BUDGETS.cls) add("medium", "performance", "CLS_HIGH", `Cumulative Layout Shift is ${r.cls} (budget ${BUDGETS.cls}).`, "Reserve image and font space to stop layout jumps.");
  if (n(host.interactionMs) > BUDGETS.inpMs * 2) add("high", "performance", "INTERACTION_SLOW", `An interaction took ${host.interactionMs}ms (budget ${BUDGETS.inpMs}ms).`, "Reduce main-thread work in event handlers; avoid synchronous heavy renders.");
  else if (n(host.interactionMs) > BUDGETS.inpMs) add("medium", "performance", "INTERACTION_SLOW", `An interaction took ${host.interactionMs}ms (budget ${BUDGETS.inpMs}ms).`, "Trim handler work and defer expensive updates.");
  if (n(r.longTaskMs) > longTaskBudget) add("medium", "performance", "LONG_TASKS", `${r.longTasks} long task(s) blocked the main thread for ${r.longTaskMs}ms beyond budget.`, "Code-split routes and defer heavy libraries and animation setup.");
  if (n(r.jsBytes) > jsBudget) add(n(r.jsBytes) > jsBudget * 2 ? "high" : "medium", "performance", "JS_HEAVY", `JavaScript payload is ${kb(n(r.jsBytes))} (budget ${kb(jsBudget)}).`, "Split routes with dynamic import, drop unused dependencies, avoid whole-library imports.");
  if (n(r.imageBytes) > BUDGETS.imageBytes) add("medium", "performance", "IMAGES_HEAVY", `Images total ${kb(n(r.imageBytes))} (budget ${kb(BUDGETS.imageBytes)}).`, "Resize and compress images, serve WebP/AVIF, and lazy-load below the fold.");
  if (n(r.imagesOversized) > 0) add("low", "performance", "IMAGES_OVERSIZED", `${r.imagesOversized} image(s) are far larger than they are displayed.`, "Serve responsive sizes (srcset/sizes).");
  if (n(r.imagesNoDimensions) > 2) add("low", "performance", "IMAGES_NO_DIMENSIONS", `${r.imagesNoDimensions} image(s) lack reserved dimensions.`, "Set width/height or aspect-ratio to prevent layout shift.");
  if (n(r.belowFoldImagesNotLazy) > 2) add("low", "performance", "IMAGES_NOT_LAZY", `${r.belowFoldImagesNotLazy} below-the-fold image(s) are not lazy-loaded.`, 'Add loading="lazy" to images below the fold.');
  return out;
}

const AXE_DIMENSION = (id: string): Dimension =>
  /color-contrast/.test(id) ? "color" : /target-size|button-name|link-name|label|select-name|input/.test(id) ? "components" : /image-alt|svg|object-alt/.test(id) ? "accessibility" : "accessibility";

export function axeFindings(violations: AxeViolation[], ctx: { route: string; viewport: string }): Finding[] {
  return violations.slice(0, 40).map((v) => {
    const impact = v.impact === "critical" ? "critical" : v.impact === "serious" ? "high" : v.impact === "moderate" ? "medium" : "low";
    // Contrast on a few elements is a polish issue; widespread contrast failure makes content unreadable.
    const severity: Severity = v.id === "color-contrast" && v.nodes.length >= 8 ? "high" : impact;
    const first = v.nodes[0];
    return {
      severity, dimension: AXE_DIMENSION(v.id), code: `AXE_${v.id.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}`, route: ctx.route, viewport: ctx.viewport,
      message: `${v.help} (${v.nodes.length} element${v.nodes.length === 1 ? "" : "s"}).`,
      fix: `Resolve the "${v.id}" accessibility rule (WCAG 2.2 AA). See https://dequeuniversity.com/rules/axe/4.10/${v.id}`,
      ...(first?.target?.[0] ? { selector: String(first.target[0]).slice(0, 160) } : {}),
    };
  });
}

/** Collapse duplicates across viewports (same code+route) and order most severe first. */
export function prioritize(findings: Finding[]): Finding[] {
  const map = new Map<string, Finding & { viewports: Set<string> }>();
  for (const f of findings) {
    const key = `${f.code}|${f.route}|${f.selector ?? ""}`;
    const prev = map.get(key);
    if (!prev) map.set(key, { ...f, viewports: new Set([f.viewport]) });
    else {
      prev.viewports.add(f.viewport);
      if (SEVERITY_ORDER.indexOf(f.severity) < SEVERITY_ORDER.indexOf(prev.severity)) { prev.severity = f.severity; prev.message = f.message; }
    }
  }
  return [...map.values()]
    .map(({ viewports, ...f }) => ({ ...f, viewport: viewports.size > 1 ? [...viewports].join(" + ") : f.viewport }))
    .sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
}

export const issueScore = (findings: Finding[]) => findings.reduce((s, f) => s + WEIGHT[f.severity], 0);

export interface DimensionScore { score: number; evidence: string[]; basis: "measured" | "measured+vision" | "automated-only" }
export type Scorecard = Record<Dimension, DimensionScore> & { overall: number };

/** Dimensions a machine cannot fully judge. Without a visual review they cannot score above 4. */
const NEEDS_VISION: Dimension[] = ["visual_identity", "composition", "content"];

export function scorecard(findings: Finding[], vision?: Partial<Record<Dimension, { score: number; note: string }>>): Scorecard {
  const card = {} as Scorecard;
  let total = 0;
  for (const dimension of DIMENSIONS) {
    const mine = findings.filter((f) => f.dimension === dimension);
    const deduction = Math.min(4, mine.reduce((s, f) => s + (f.severity === "critical" ? 2.5 : f.severity === "high" ? 1.25 : f.severity === "medium" ? 0.6 : 0.2), 0));
    let score = 5 - deduction;
    let basis: DimensionScore["basis"] = "measured";
    const evidence = mine.slice(0, 6).map((f) => `${f.severity.toUpperCase()}: ${f.message}`);
    const v = vision?.[dimension];
    if (NEEDS_VISION.includes(dimension)) {
      if (v) { score = Math.min(score, v.score); basis = "measured+vision"; evidence.push(`Visual review: ${v.note}`); }
      else { score = Math.min(score, 4); basis = "automated-only"; evidence.push("Not visually reviewed: capped at 4 until a screenshot review is recorded."); }
    } else if (v) { score = (score + v.score) / 2; basis = "measured+vision"; evidence.push(`Visual review: ${v.note}`); }
    score = Math.max(1, Math.min(5, Math.round(score * 2) / 2));
    if (!evidence.length) evidence.push("No issues detected by the automated checks.");
    card[dimension] = { score, evidence, basis };
    total += score;
  }
  card.overall = Math.round((total / DIMENSIONS.length) * 10) / 10;
  return card;
}

/** What the builder agent receives: the few highest-impact fixes, scoped, with the merchant's brand protected. */
export function repairBrief(findings: Finding[], opts: { max?: number; minSeverity?: Severity } = {}): string {
  const min = SEVERITY_ORDER.indexOf(opts.minSeverity ?? "high");
  const top = prioritize(findings).filter((f) => SEVERITY_ORDER.indexOf(f.severity) <= min).slice(0, opts.max ?? 6);
  if (!top.length) return "";
  return [
    "A rendered-page review found the issues below. Fix only these, with the smallest edits that resolve them.",
    "Do not change the brand direction, palette, typography choices, copy or layout concept the merchant approved.",
    ...top.map((f, i) => `${i + 1}. [${f.severity.toUpperCase()}] ${f.route} @ ${f.viewport}: ${f.message} Fix: ${f.fix}${f.selector ? ` (element: ${f.selector})` : ""}`),
    "After editing, re-run the visual checks for the affected routes; do not claim a fix without re-checking.",
  ].join("\n");
}

export interface CritiqueIteration { n: number; issueScore: number; counts: Record<Severity, number>; overall: number }
export type LoopOutcome = "passed" | "iteration_cap" | "no_improvement" | "repeated_findings" | "repair_failed";

/**
 * Bounded critique -> repair loop. It always stops: when no finding at or above `minSeverity` remains, after
 * `maxIterations` repairs, when a repair made things no better, or when the same top issues keep coming back.
 * Remaining issues are returned (never silently dropped) so they can be documented.
 */
export async function critiqueRepairLoop<R extends { findings: Finding[]; scorecard: Scorecard }>(deps: {
  critique(): Promise<R>;
  repair(brief: string, iteration: number): Promise<void>;
  maxIterations?: number;
  minSeverity?: Severity;
}): Promise<{ outcome: LoopOutcome; before: R; after: R; iterations: CritiqueIteration[] }> {
  const max = Math.max(1, Math.min(deps.maxIterations ?? 3, 5));
  const min = SEVERITY_ORDER.indexOf(deps.minSeverity ?? "high");
  const counts = (f: Finding[]) => Object.fromEntries(SEVERITY_ORDER.map((s) => [s, f.filter((x) => x.severity === s).length])) as Record<Severity, number>;
  const blocking = (f: Finding[]) => f.filter((x) => SEVERITY_ORDER.indexOf(x.severity) <= min);
  const first = await deps.critique();
  let current = first;
  const iterations: CritiqueIteration[] = [{ n: 0, issueScore: issueScore(first.findings), counts: counts(first.findings), overall: first.scorecard.overall }];
  const seen = new Map<string, number>();
  for (let i = 1; i <= max; i++) {
    if (!blocking(current.findings).length) return { outcome: "passed", before: first, after: current, iterations };
    const fingerprint = prioritize(blocking(current.findings)).slice(0, 4).map((f) => `${f.code}|${f.route}`).join(";");
    const repeats = (seen.get(fingerprint) ?? 0) + 1;
    seen.set(fingerprint, repeats);
    if (repeats >= 2) return { outcome: "repeated_findings", before: first, after: current, iterations };
    try { await deps.repair(repairBrief(current.findings, { minSeverity: deps.minSeverity }), i); } catch { return { outcome: "repair_failed", before: first, after: current, iterations }; }
    const next = await deps.critique();
    const worse = issueScore(next.findings) >= iterations[iterations.length - 1].issueScore;
    iterations.push({ n: i, issueScore: issueScore(next.findings), counts: counts(next.findings), overall: next.scorecard.overall });
    current = next;
    if (!blocking(current.findings).length) return { outcome: "passed", before: first, after: current, iterations };
    if (worse) return { outcome: "no_improvement", before: first, after: current, iterations };
  }
  return { outcome: "iteration_cap", before: first, after: current, iterations };
}
