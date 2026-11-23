import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'bench', 'out');
await fs.mkdir(outDir, { recursive: true });

const args = Object.fromEntries(process.argv.slice(2).map((arg) => {
  const [k, ...rest] = arg.split('=');
  return [k.replace(/^--/, ''), rest.join('=')];
}));

const baseUrl = args.url || 'http://localhost:8080';
const prompt = args.prompt || 'Build BeeJu Service, a modern, trustworthy, mobile-first services marketplace for customers in Accra, Ghana, focused on web services. Include a welcoming homepage, service catalog and detail pages, customer accounts, and a clear contact or checkout path. Use a polished, friendly visual identity.';
const runName = args.run || 'baseline-run-1';
const email = args.email || 'admin@example.local';
const password = args.password || 'Admin1234';
const maxRunMs = Number(args.maxMs || 600000);

const trace = {
  runName,
  baseUrl,
  prompt,
  startedAt: new Date().toISOString(),
  events: [],
  browserLogs: [],
  reqs: [],
  errors: [],
  screenshotPath: '',
  finalState: null,
};

const record = (step, payload = {}) => {
  trace.events.push({
    step,
    at: new Date().toISOString(),
    elapsedMs: Date.now() - trace.startedAtMs,
    ...payload,
  });
};

trace.startedAtMs = Date.now();

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } });
page.on('console', (msg) => {
  trace.browserLogs.push({
    type: msg.type(),
    text: msg.text(),
    timestamp: new Date().toISOString(),
  });
});
page.on('pageerror', (err) => {
  trace.errors.push({
    type: 'pageerror',
    message: String(err),
    timestamp: new Date().toISOString(),
  });
});
page.on('request', (req) => {
  if (req.url().includes('/api/') || req.url().includes('/v1/') || req.url().includes('cloudflare') || req.url().includes('openai')) {
    trace.reqs.push({
      type: 'request',
      method: req.method(),
      url: req.url(),
      timestamp: new Date().toISOString(),
    });
  }
});
page.on('response', (res) => {
  if (res.url().includes('/api/') || res.url().includes('/v1/') || res.url().includes('cloudflare') || res.url().includes('openai')) {
    trace.reqs.push({
      type: 'response',
      status: res.status(),
      url: res.url(),
      timestamp: new Date().toISOString(),
    });
  }
});

try {
  record('browser-launch');
  await page.goto(`${baseUrl}/login`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  record('login-page-loaded');
  await page.fill('input[name="email"], input[type="email"]', email);
  await page.fill('input[name="password"], input[type="password"]', password);
  await page.click('button:has-text("Sign in")');
  await page.waitForURL('**/', { timeout: 20000 });
  record('authenticated');

  const input = page.locator('[role="textbox"]').first();
  await input.waitFor({ timeout: 30000 });
  await input.fill(prompt);
  record('prompt-filled', { selector: '[role="textbox"]' });

  const buildButton = page.getByRole('button', { name: /Build|Send/ }).first();
  await buildButton.click();
  record('send-click', { label: await buildButton.textContent().catch(() => '') });

  const deadline = Date.now() + maxRunMs;
  while (Date.now() < deadline) {
    const bodyText = await page.locator('body').innerText();
    const iframeCount = await page.locator('iframe').count().catch(() => 0);
    const previewVisible = iframeCount > 0 || /preview|app ready|browser|complete/i.test(bodyText);
    if (previewVisible || /thinking|planning|building|generating|reviewing|writing|installing|running/i.test(bodyText)) {
      record('ui-status', { bodyPreview: bodyText.slice(0, 500) });
    }
    const maybePreview = await page.locator('iframe').evaluateAll((frames) => frames.map((frame) => frame.getAttribute('src') || '')).catch(() => []);
    if (maybePreview.length > 0) {
      record('preview-iframe-found', { url: maybePreview[0] });
      break;
    }
    await page.waitForTimeout(5000);
  }

  const screenshotPath = path.join(outDir, `${runName}.png`);
  await page.screenshot({ path: screenshotPath, fullPage: true });
  trace.screenshotPath = screenshotPath;
  record('screenshot-saved', { path: screenshotPath });

  const finalHtml = await page.locator('body').innerText();
  trace.finalState = {
    bodySnippet: finalHtml.slice(0, 2000),
    iframeCount: await page.locator('iframe').count().catch(() => 0),
    url: page.url(),
  };
  record('end-of-run');
} catch (error) {
  trace.errors.push({
    type: 'fatal',
    message: error instanceof Error ? error.stack || error.message : String(error),
    timestamp: new Date().toISOString(),
  });
  record('fatal-error', { message: error instanceof Error ? error.message : String(error) });
} finally {
  const tracePath = path.join(outDir, `${runName}.json`);
  await fs.writeFile(tracePath, JSON.stringify(trace, null, 2));
  await browser.close();
  console.log(JSON.stringify({ tracePath, screenshotPath: trace.screenshotPath || '', finalStatus: trace.finalState ? 'captured' : 'failed' }, null, 2));
}
