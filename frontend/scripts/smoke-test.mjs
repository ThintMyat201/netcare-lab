// Browser smoke test for a running Atlas NetCare (frontend + backend + MongoDB, demo mode).
//
//   cd frontend && npm run smoke                      # app on http://localhost:3000
//   APP_URL=http://localhost:3100 npm run smoke       # another address
//   CHROME=/path/to/chrome npm run smoke              # Chrome somewhere unusual
//
// Signs in as each role with the Quick Demo Access buttons, clicks through every page in the sidebar, does a
// few real actions (start a shift, save an inspection, reload, poll live metrics, sign out) and fails if the
// browser logged any console error or warning, uncaught exception, unhandled promise rejection or failed API
// call. It drives headless Chrome over the DevTools protocol with Node's built-in WebSocket: no extra packages.
// Best run on a freshly reset demo database (backend: reset_demo.py), but it also works on a used one.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const APP = process.env.APP_URL || 'http://localhost:3000';
const PORT = 9333;
const CHROME =
  process.env.CHROME ||
  [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].find(existsSync);
if (!CHROME) {
  console.error('Chrome was not found. Set CHROME=/path/to/chrome.');
  process.exit(2);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

const profile = mkdtempSync(join(tmpdir(), 'atlas-smoke-'));
const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1440,900',
    'about:blank',
  ],
  { stdio: 'ignore' },
);
const finish = async code => {
  // Wait for Chrome to quit before deleting its profile; cleanup never changes the test result.
  const exited = new Promise(resolve => chrome.once('exit', resolve));
  chrome.kill();
  await Promise.race([exited, sleep(5000)]);
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // a leftover folder in the system temp directory is harmless
  }
  process.exit(code);
};

let target;
for (let i = 0; i < 80 && !target; i++) {
  try {
    target = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find(t => t.type === 'page');
  } catch {
    await sleep(250);
  }
}
if (!target) {
  console.error('Could not connect to headless Chrome.');
  await finish(2);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r, { once: true }));

let nextId = 1;
const pending = new Map();
const listeners = [];
ws.addEventListener('message', ({ data }) => {
  const msg = JSON.parse(data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  } else if (msg.method) listeners.forEach(fn => fn(msg));
});
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, m => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });

// ---- What the browser reports --------------------------------------------------------------------------------
let step = 'open app';
const issues = [];
const apiErrors = [];
let apiCalls = 0;
const requests = new Map();
listeners.push(({ method, params }) => {
  if (method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(params.type)) {
    const text = params.args.map(a => a.value ?? a.description ?? '').join(' ');
    issues.push(`[${step}] console.${params.type}: ${text.split('\n')[0].slice(0, 200)}`);
  }
  if (method === 'Runtime.exceptionThrown') {
    const d = params.exceptionDetails;
    issues.push(`[${step}] ${d.text} ${(d.exception?.description || '').split('\n')[0]}`);
  }
  if (method === 'Log.entryAdded' && params.entry.level === 'error') {
    issues.push(`[${step}] ${params.entry.text} ${params.entry.url || ''}`);
  }
  if (method === 'Network.requestWillBeSent' && params.request.url.includes('/api/')) {
    requests.set(params.requestId, params.request.method);
  }
  if (method === 'Network.responseReceived' && requests.has(params.requestId)) {
    apiCalls += 1;
    if (params.response.status >= 400) {
      const path = new URL(params.response.url).pathname;
      apiErrors.push(`[${step}] ${requests.get(params.requestId)} ${path} → ${params.response.status}`);
    }
  }
  if (method === 'Network.loadingFailed' && requests.has(params.requestId) && !params.canceled) {
    apiErrors.push(`[${step}] ${requests.get(params.requestId)} request failed: ${params.errorText}`);
  }
  if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') requests.delete(params.requestId);
});
for (const domain of ['Runtime', 'Log', 'Page', 'Network']) await send(`${domain}.enable`);

// ---- Page helpers ----------------------------------------------------------------------------------------------
const evaluate = async expression => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`script error: ${r.exceptionDetails.text}`);
  return r.result.value;
};
const exists = selector => evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
const settle = async (quietMs = 800, maxMs = 15000) => {
  const until = Date.now() + maxMs;
  let quietSince = Date.now();
  while (Date.now() < until) {
    if (requests.size) quietSince = Date.now();
    else if (Date.now() - quietSince >= quietMs) return;
    await sleep(100);
  }
};
const waitFor = async (selector, ms = 15000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await exists(selector)) return;
    await sleep(150);
  }
  throw new Error(`"${selector}" never appeared`);
};
const click = async selector => {
  await waitFor(selector);
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
};

let role = 'signed out';
const log = message => console.log(`  ✓ ${message}`);
async function visit(path) {
  step = `${role} ${path}`;
  const nav = `[data-testid="nav-${path === '/' ? 'overview' : path.slice(1)}"]`;
  // Sidebar link when the role has one; otherwise follow an in-app link (e.g. System Alerts opens from the bell).
  if (await exists(nav)) await click(nav);
  else
    await evaluate(`history.pushState({}, '', ${JSON.stringify(path)}); dispatchEvent(new PopStateEvent('popstate'))`);
  await settle();
  const landed = await evaluate('location.pathname');
  if (landed !== path) throw new Error(`opening ${path} redirected to ${landed}`);
  const title = await evaluate(`document.querySelector('[data-testid="page-title"]')?.textContent?.trim()`);
  log(`${role.padEnd(9)} ${path.padEnd(12)} ${title}`);
}
async function signIn(demoId, label) {
  role = label;
  step = `${label} sign-in`;
  await click(`[data-testid="demo-${demoId}"]`);
  await click('[data-testid="login-submit"]');
  await waitFor('[data-testid="page-title"]');
  await settle();
  log(`${label.padEnd(9)} signed in`);
}
async function signOut() {
  step = `${role} sign-out`;
  await click('[data-testid="open-account"]');
  await click('[data-testid="logout-button"]');
  await waitFor('[data-testid="login-email"]');
  await settle();
  log(`${role.padEnd(9)} signed out`);
  role = 'signed out';
}

// ---- The run ---------------------------------------------------------------------------------------------------
const failures = [];
async function asRole(name, fn) {
  try {
    await fn();
  } catch (e) {
    failures.push(`${name} (${step}): ${e.message}`);
    // Start the next role from a clean sign-in page: drop this role's cookies and stored session.
    await send('Network.clearBrowserCookies');
    await evaluate('localStorage.clear(); sessionStorage.clear()');
    await send('Page.navigate', { url: APP });
    await waitFor('[data-testid="login-email"]', 30000).catch(() => {});
    await settle();
    role = 'signed out';
  }
}

console.log(`Atlas NetCare smoke test → ${APP}`);
await send('Page.navigate', { url: APP });
try {
  await waitFor('[data-testid="login-email"]', 30000);
} catch {
  console.error(`The sign-in page did not load at ${APP}. Is the frontend running?`);
  await finish(2);
}
await settle();

await asRole('IT Assistant', async () => {
  await signIn('assistant', 'assistant');
  for (const path of ['/', '/shifts', '/checklists', '/activity']) await visit(path);
  await visit('/shifts');
  step = 'assistant start shift';
  if (await exists('[data-testid="start-shift-seed-0"]')) {
    await click('[data-testid="start-shift-seed-0"]');
    await settle(1200);
    log('assistant started today’s shift');
  } else log('assistant was already on duty');
  await visit('/checklists');
  step = 'assistant inspect pc-01';
  await click('[data-testid="pc-pc-01"]');
  for (const check of ['power', 'display', 'peripherals', 'network', 'software']) {
    await click(`[data-testid="check-${check}-pass"]`);
  }
  await click('[data-testid="save-inspection"]');
  await waitFor('[data-testid="inspection-saved"]');
  await click('[data-testid="inspection-done"]');
  await settle();
  log('assistant saved an inspection of PC-CL-A-01');
  step = 'assistant reload';
  await send('Page.reload');
  await waitFor('[data-testid="page-title"]');
  await settle();
  log('assistant session survived a page reload');
  await signOut();
});

await asRole('Network Engineer', async () => {
  await signIn('engineer', 'engineer');
  for (const path of ['/', '/tickets', '/monitoring', '/alerts', '/activity']) await visit(path);
  await visit('/monitoring');
  step = 'engineer poll live metrics';
  await click('[data-testid="generate-sample"]');
  await settle(1500);
  log('engineer polled live metrics');
  await signOut();
});

await asRole('Administrator', async () => {
  await signIn('owner', 'admin');
  const pages = ['/', '/monitoring', '/tickets', '/checklists', '/alerts', '/shifts', '/assets', '/locations'];
  for (const path of [...pages, '/users', '/reports', '/audit']) await visit(path);
  await signOut();
});

ws.close();
console.log(`\n${apiCalls} API calls checked.`);
const problems = [...failures.map(f => `FAILED ${f}`), ...apiErrors, ...issues];
if (problems.length) {
  console.log(`\n✗ ${problems.length} problem(s):`);
  problems.forEach(p => console.log(`  - ${p}`));
  await finish(1);
}
console.log('✓ No console errors or warnings, uncaught exceptions, unhandled rejections or failed API calls.');
await finish(0);
