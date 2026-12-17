/**
 * End-to-end browser test for the static site.
 *
 * Requires Node 22+ (global WebSocket/fetch) and a local Chrome/Chromium/Edge.
 * It starts a static file server, launches headless Chrome, waits for Pyodide,
 * runs every reference solution through the real UI, and checks the learning
 * records, the timeout/recovery path, resume-on-reload, and mobile layout.
 *
 *   node tests/browser_smoke.mjs
 *   CHROME_PATH="..." node tests/browser_smoke.mjs
 */

import http from "node:http";
import { readFile, rm, mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const SHOTS = path.join(ROOT, "tests", "screenshots");
const PROFILE = path.join(ROOT, "tests", ".chrome-profile");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".whl": "application/octet-stream",
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.next = 1;
    this.pending = new Map();
    this.handlers = new Map();
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const waiter = this.pending.get(message.id);
        if (!waiter) return;
        this.pending.delete(message.id);
        if (message.error) waiter.reject(new Error(JSON.stringify(message.error)));
        else waiter.resolve(message.result);
        return;
      }
      if (message.method) {
        for (const handler of this.handlers.get(message.method) || []) handler(message.params);
      }
    };
  }

  send(method, params = {}) {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, handler) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(handler);
  }

  async eval(expression) {
    const response = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (response.exceptionDetails) {
      throw new Error(
        `page eval failed: ${response.exceptionDetails.text} ${
          response.exceptionDetails.exception?.description || ""
        }`,
      );
    }
    return response.result?.value;
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  return candidates.find((candidate) => candidate && existsSync(candidate));
}

let cdp;
let chrome;
let ws;
let server;
let serverBase;
let pageLogs = [];
let debugPort;

function createServer() {
  return http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      let relative = decodeURIComponent(url.pathname);
      if (relative.endsWith("/")) relative += "index.html";
      const file = path.resolve(ROOT, `.${relative}`);
      if (file !== ROOT && !file.startsWith(`${ROOT}${path.sep}`)) {
        response.writeHead(403).end("forbidden");
        return;
      }
      const data = await readFile(file);
      response.writeHead(200, {
        "content-type": MIME[path.extname(file)] || "application/octet-stream",
        "cache-control": "no-store",
      });
      response.end(data);
    } catch {
      response.writeHead(404).end("not found");
    }
  });
}

async function waitFor(expression, { timeout = 30_000, interval = 200, label = "condition" } = {}) {
  const started = Date.now();
  let last = "";
  while (Date.now() - started < timeout) {
    try {
      const value = await cdp.eval(expression);
      if (value) return value;
      last = String(value);
    } catch (error) {
      last = error.message;
    }
    await sleep(interval);
  }
  throw new Error(`Timed out waiting for ${label}; last=${last}`);
}

async function screenshot(name) {
  const result = await cdp.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  });
  const data = Buffer.from(result.data, "base64");
  if (data.length < 5_000) throw new Error(`Screenshot ${name} is suspiciously small (${data.length} bytes)`);
  await writeFile(path.join(SHOTS, name), data);
  console.log(`  saved tests/screenshots/${name} (${data.length.toLocaleString()} bytes)`);
}

async function waitRunnerReady(timeout = 420_000) {
  const started = Date.now();
  let last = "missing runtime status";
  while (Date.now() - started < timeout) {
    try {
      last = await cdp.eval(`(() => {
        const node = document.querySelector('#runtime-status');
        return {
          state: node?.dataset.state || 'missing',
          label: node?.querySelector('#runtime-label')?.textContent || '',
          title: node?.title || '',
        };
      })()`);
      if (last.state === "ready") return;
      if (last.state === "failed") {
        throw new Error(`Python runner failed: ${last.title || last.label || "unknown error"}`);
      }
    } catch (error) {
      if (String(error.message).includes("Python runner failed:")) throw error;
      last = { state: "eval-error", title: error.message };
    }
    await sleep(500);
  }
  throw new Error(`Timed out waiting for Python runner ready; last=${JSON.stringify(last)}`);
}

async function navigateModule(id) {
  await cdp.eval(`location.hash = ${JSON.stringify(`#/module/${encodeURIComponent(id)}`)}; true`);
  await waitFor(
    `!!document.querySelector('.module-view[data-module-id="${id}"] .editor-input')`,
    { timeout: 45_000, label: `module ${id}` },
  );
}

async function navigatePractice(id) {
  await cdp.eval(`location.hash = ${JSON.stringify(`#/practice/${encodeURIComponent(id)}`)}; true`);
  await waitFor(
    `!!document.querySelector('.practice-view[data-module-id="${id}"] .editor-input')`,
    { timeout: 45_000, label: `practice ${id}` },
  );
}

async function setEditor(code) {
  const ok = await cdp.eval(`(() => {
    const textarea = document.querySelector('.editor-input');
    if (!textarea) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(textarea, ${JSON.stringify(code)});
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    return textarea.value === ${JSON.stringify(code)};
  })()`);
  if (!ok) throw new Error("Could not set editor value");
  await sleep(80);
}

async function clickRun() {
  await waitFor(`!!document.querySelector('#run-button') && !document.querySelector('#run-button').disabled`, {
    timeout: 180_000,
    interval: 200,
    label: "run button enabled",
  });
  await cdp.eval(`document.querySelector('#run-button').click(); true`);
}

const RESULT_INFO_EXPRESSION = `(() => {
  const panel = document.querySelector('#result-panel');
  if (!panel) return null;
  const clean = (value) => (value || '').replace(/\\s+/g, ' ').trim();
  return {
    running: !!panel.querySelector('.result-running'),
    score: clean(panel.querySelector('.score-badge')?.textContent),
    passedItems: panel.querySelectorAll('.check-item.is-pass').length,
    failedItems: panel.querySelectorAll('.check-item.is-fail').length,
    failed: Array.from(panel.querySelectorAll('.check-item.is-fail')).map((item) => clean(item.innerText)).slice(0, 8),
    error: panel.querySelector('.result-error') ? clean(panel.querySelector('.result-error').innerText) : '',
    figures: panel.querySelectorAll('.result-figure img').length,
  };
})()`;

async function readResult() {
  return cdp.eval(RESULT_INFO_EXPRESSION);
}

async function waitForResult(timeout = 420_000) {
  await waitFor(
    `(() => {
      const panel = document.querySelector('#result-panel');
      if (!panel || panel.querySelector('.result-running')) return false;
      return !!(panel.querySelector('.score-badge') || panel.querySelector('.result-error'));
    })()`,
    { timeout, interval: 250, label: "graded result" },
  );
  return readResult();
}

async function parseScore(score) {
  const match = String(score).match(/^(\d+)\s*\/\s*(\d+)/);
  return match ? { passed: Number(match[1]), total: Number(match[2]) } : null;
}

async function scrollLabToBottom() {
  await cdp.eval(`(() => {
    const body = document.querySelector('.lab-body');
    if (body) body.scrollTop = body.scrollHeight;
    return true;
  })()`);
  await sleep(150);
}

async function scrollLabToTop() {
  await cdp.eval(`(() => {
    const body = document.querySelector('.lab-body');
    if (body) body.scrollTop = 0;
    return true;
  })()`);
  await sleep(100);
}

async function runSolution(module, exercise) {
  const total = exercise.checks.length;
  await setEditor(exercise.solution);
  await clickRun();
  const info = await waitForResult();
  if (info.error) {
    throw new Error(`${module.id} environment/runtime error: ${info.error.slice(0, 500)}`);
  }
  const score = await parseScore(info.score);
  if (!score || score.passed !== total || score.total !== total) {
    throw new Error(
      `${module.id} failed checks (${info.score || "no score"}): ${info.failed.join(" || ")}`,
    );
  }
  if (info.passedItems !== total || info.failedItems !== 0) {
    throw new Error(
      `${module.id} DOM check mismatch: passedItems=${info.passedItems}, failedItems=${info.failedItems}, total=${total}`,
    );
  }
  if (exercise.packages.includes("matplotlib")) {
    await waitFor(
      `(() => {
        const images = Array.from(document.querySelectorAll('#result-panel .result-figure img'));
        return images.length > 0 && images.every((image) => image.complete && image.naturalWidth > 0);
      })()`,
      { timeout: 45_000, label: `${module.id} figure image` },
    );
    info.figures = await cdp.eval(`document.querySelectorAll('#result-panel .result-figure img').length`);
  }
  return info;
}

async function openModuleAndWaitRunner(module) {
  await navigateModule(module.id);
  await waitRunnerReady();
}

async function stateSummary() {
  return cdp.eval(`(() => {
    const stored = JSON.parse(localStorage.getItem('mech-python-lab.v1') || 'null');
    if (!stored) return null;
    return {
      progress: Object.keys(stored.progress || {}),
      practiceProgress: Object.keys(stored.practiceProgress || {}),
      snippets: (stored.snippets || []).map((snippet) => ({ title: snippet.title, moduleId: snippet.moduleId })),
      notes: Object.entries(stored.notes || {}).filter(([, note]) => note.text.trim()).map(([id, note]) => ({ id, text: note.text })),
      lastLocation: stored.lastLocation,
    };
  })()`);
}

async function main() {
  const manifest = JSON.parse(await readFile(path.join(ROOT, "content", "course.json"), "utf8"));
  const exercises = new Map();
  for (const module of manifest.modules) {
    const exercise = JSON.parse(await readFile(path.join(ROOT, "content", module.exercise), "utf8"));
    exercises.set(module.id, exercise);
  }
  const practiceBank = JSON.parse(
    await readFile(path.join(ROOT, "content", manifest.practice.bank), "utf8"),
  );
  const practiceGrading = JSON.parse(
    await readFile(path.join(ROOT, "content", manifest.practice.grading), "utf8"),
  );

  server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  serverBase = `http://127.0.0.1:${server.address().port}/`;

  const chromePath = findChrome();
  if (!chromePath) throw new Error("Chrome/Chromium was not found. Set CHROME_PATH.");
  debugPort = await freePort();
  await mkdir(SHOTS, { recursive: true });
  await rm(PROFILE, { recursive: true, force: true });
  await mkdir(PROFILE, { recursive: true });

  chrome = spawn(
    chromePath,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-dev-shm-usage",
      "--remote-allow-origins=*",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${PROFILE}`,
      "--window-size=1440,1000",
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  const target = await (async () => {
    const started = Date.now();
    while (Date.now() - started < 30_000) {
      try {
        const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
        if (response.ok) {
          const list = await response.json();
          const page = list.find((item) => item.type === "page");
          if (page) return page;
        }
      } catch {
        // Chrome is still starting.
      }
      await sleep(250);
    }
    throw new Error("Chrome DevTools endpoint did not become available.");
  })();

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error("Could not connect to Chrome DevTools WebSocket."));
  });
  cdp = new CDP(ws);
  cdp.on("Runtime.consoleAPICalled", (params) => {
    const text = params.args.map((arg) => arg.value ?? arg.description ?? "").join(" ");
    pageLogs.push(`${params.type}: ${text}`);
  });
  cdp.on("Runtime.exceptionThrown", (params) => {
    pageLogs.push(`EXCEPTION: ${params.exceptionDetails.exception?.description || params.exceptionDetails.text}`);
  });
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
    screenWidth: 1440,
    screenHeight: 1000,
  });

  console.log("Navigating to", serverBase);
  await cdp.send("Page.navigate", { url: serverBase });
  await waitFor(
    `!!document.querySelector('.home-view') && document.querySelectorAll('.module-card').length === ${manifest.modules.length}`,
    { timeout: 45_000, label: "home page" },
  );
  await waitRunnerReady();
  await sleep(300);
  await screenshot("home-desktop.png");

  const summary = [];
  const practiceSummary = [];
  for (const module of manifest.modules) {
    const exercise = exercises.get(module.id);
    console.log(`\nModule ${module.id}: ${exercise.title}`);
    await openModuleAndWaitRunner(module);

    if (module.id === "01-basics") {
      // First run: the untouched starter should fail and show line-linked feedback.
      await clickRun();
      const starterInfo = await waitForResult(60_000);
      if (starterInfo.error) throw new Error(`Starter should run, got error: ${starterInfo.error}`);
      const starterScore = await parseScore(starterInfo.score);
      if (!starterScore || starterScore.passed >= starterScore.total) {
        throw new Error(`Starter code unexpectedly passed: ${starterInfo.score}`);
      }
      const jump = await cdp.eval(`(() => {
        const button = document.querySelector('#result-panel [data-action="goto-line"]');
        if (!button) return null;
        const line = Number(button.dataset.line);
        button.click();
        const textarea = document.querySelector('.editor-input');
        const current = textarea.value.slice(0, textarea.selectionStart).split('\\n').length;
        return { line, current, focused: document.activeElement === textarea };
      })()`);
      if (!jump || jump.line !== jump.current || !jump.focused) {
        throw new Error(`Line-jump feedback did not select the reported line: ${JSON.stringify(jump)}`);
      }
      await scrollLabToBottom();
      await screenshot("lesson1-feedback.png");
      console.log(`  starter feedback OK: ${starterInfo.score}; line jump → ${jump.line}`);
      await scrollLabToTop();
    }

    const info = await runSolution(module, exercise);
    if (module.id === "01-basics") {
      await scrollLabToBottom();
      await screenshot("lesson1-success.png");
    }
    if (module.id === "project-tensile") {
      await scrollLabToBottom();
      await screenshot("project-success.png");
    }
    const state = await stateSummary();
    if (!state?.progress.includes(module.id)) {
      throw new Error(`${module.id} passed but progress was not recorded in localStorage`);
    }
    summary.push({
      id: module.id,
      score: info.score,
      figures: info.figures,
    });
    console.log(`  PASS ${info.score}${info.figures ? ` · ${info.figures} figure image(s)` : ""}`);
  }

  const afterModules = await stateSummary();
  if (afterModules.progress.length !== manifest.modules.length) {
    throw new Error(`Expected ${manifest.modules.length} completed modules, got ${afterModules.progress.length}`);
  }
  console.log(`\nAll ${manifest.modules.length} modules passed and were saved.`);

  /* Codebook + notes drawers, on the final project page. */
  await cdp.eval(`document.querySelector('[data-action="save-snippet"]').click(); true`);
  await waitFor(`document.querySelector('#codebook-dialog')?.open === true`, {
    timeout: 5_000,
    label: "codebook dialog",
  });
  const prefill = await cdp.eval(`document.querySelector('#snippet-title')?.value || ''`);
  if (!prefill) throw new Error("Codebook composer should be prefilled from the current lesson.");
  await cdp.eval(`document.querySelector('#snippet-form button[type="submit"]').click(); true`);
  await waitFor(`document.querySelectorAll('#codebook-panel .snippet-card').length === 1`, {
    timeout: 5_000,
    label: "saved snippet card",
  });
  await cdp.eval(`document.querySelector('#codebook-dialog [data-close-dialog]').click(); true`);
  await waitFor(`document.querySelector('#codebook-dialog')?.open === false`, {
    timeout: 5_000,
    label: "codebook closed",
  });

  await cdp.eval(`document.querySelector('#tab-notes').click(); true`);
  const noteText = "项目心得：kN 要乘 1000，E 用 MPa 拟合，最后记得 index=False。";
  await cdp.eval(`(() => {
    const area = document.querySelector('#notes-input');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(area, ${JSON.stringify(noteText)});
    area.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await waitFor(
    `(() => {
      const stored = JSON.parse(localStorage.getItem('mech-python-lab.v1') || 'null');
      return stored?.notes?.['project-tensile']?.text === ${JSON.stringify(noteText)};
    })()`,
    { timeout: 5_000, label: "note autosave" },
  );
  await cdp.eval(`document.querySelector('#open-notes').click(); true`);
  await waitFor(`document.querySelector('#notes-dialog')?.open === true`, {
    timeout: 5_000,
    label: "notes drawer open",
  });
  const noteCards = await cdp.eval(`document.querySelectorAll('#notes-drawer-panel .note-card').length`);
  if (noteCards !== 1) throw new Error(`Expected one note card, got ${noteCards}`);
  await cdp.eval(`document.querySelector('#notes-dialog [data-close-dialog]').click(); true`);
  await waitFor(`document.querySelector('#notes-dialog')?.open === false`, {
    timeout: 5_000,
    label: "notes drawer closed",
  });
  await cdp.eval(`document.querySelector('#open-codebook').click(); true`);
  await waitFor(`document.querySelector('#codebook-dialog')?.open === true`, {
    timeout: 5_000,
    label: "codebook drawer open",
  });
  const snippetCards = await cdp.eval(`document.querySelectorAll('#codebook-panel .snippet-card').length`);
  if (snippetCards !== 1) throw new Error(`Expected one snippet card, got ${snippetCards}`);
  await cdp.eval(`document.querySelector('#codebook-dialog [data-close-dialog]').click(); true`);
  console.log("Codebook and note drawers work and persist to localStorage.");

  /* Course outline and practice bank pages. */
  console.log("\nChecking the course outline and practice-bank pages…");
  await cdp.eval(`location.hash = '#/outline'; true`);
  await waitFor(
    `document.querySelectorAll('#outline-article table tbody tr').length === 11 && !!document.querySelector('#outline-article h1')`,
    { timeout: 15_000, label: "outline page" },
  );
  const outlineInfo = await cdp.eval(`(() => ({
    title: document.querySelector('#outline-article h1')?.textContent || '',
    rows: document.querySelectorAll('#outline-article table tbody tr').length,
    navActive: document.querySelector('.nav-utility[href="#/outline"]')?.classList.contains('is-current') || false,
  }))()`);
  if (!outlineInfo.title.includes("课程大纲") || outlineInfo.rows !== 11 || !outlineInfo.navActive) {
    throw new Error(`Outline page is incomplete: ${JSON.stringify(outlineInfo)}`);
  }
  await sleep(300);
  await screenshot("outline-desktop.png");
  await cdp.eval(`document.querySelector('.nav-utility[href="#/practice"]').click(); true`);
  await waitFor(
    `!!document.querySelector('.practice-bank') && document.querySelectorAll('#practice-grid .practice-card').length === ${practiceBank.length}`,
    { timeout: 15_000, label: "practice bank page" },
  );
  const bankInfo = await cdp.eval(`(() => ({
    cards: document.querySelectorAll('#practice-grid .practice-card').length,
    rules: document.querySelector('#bank-rules')?.innerText || '',
    navActive: document.querySelector('.nav-utility[href="#/practice"]')?.classList.contains('is-current') || false,
  }))()`);
  if (bankInfo.cards !== practiceBank.length || !bankInfo.rules.includes("判题规则") || !bankInfo.navActive) {
    throw new Error(`Practice bank page is incomplete: ${JSON.stringify({ ...bankInfo, rules: bankInfo.rules.slice(0, 80) })}`);
  }
  await sleep(300);
  await screenshot("practice-bank.png");
  console.log(`  outline: 11 rows; practice bank: ${practiceBank.length} cards with grading rules.`);

  /* Run every practice-bank reference solution through the real editor. */
  console.log("\nRunning all practice-bank questions…");
  for (const question of practiceBank) {
    const config = practiceGrading[question.id];
    const exercise = {
      checks: config.checks,
      solution: config.solution || question.solution,
      packages: config.packages || [],
    };
    await navigatePractice(question.id);
    const pageInfo = await cdp.eval(`(() => ({
      title: document.querySelector('.practice-view #lesson-article h1')?.textContent || '',
      checks: document.querySelectorAll('#lesson-article li').length,
      solutionCollapsed: !document.querySelector('.solution-details')?.open,
    }))()`);
    if (pageInfo.title !== question.title || !pageInfo.solutionCollapsed) {
      throw new Error(`Practice page did not render correctly for ${question.id}: ${JSON.stringify(pageInfo)}`);
    }
    const info = await runSolution(question, exercise);
    const state = await stateSummary();
    if (!state?.practiceProgress.includes(question.id)) {
      throw new Error(`${question.id} passed but practiceProgress was not recorded`);
    }
    if (state.progress.length !== manifest.modules.length) {
      throw new Error(`${question.id} should not change the main-course progress count`);
    }
    practiceSummary.push({ id: question.id, score: info.score, figures: info.figures });
    console.log(`  PASS ${question.id} ${info.score}${info.figures ? ` · ${info.figures} figure(s)` : ""}`);
  }
  const afterPractice = await stateSummary();
  if (afterPractice.practiceProgress.length !== practiceBank.length) {
    throw new Error(`Expected ${practiceBank.length} practice completions, got ${afterPractice.practiceProgress.length}`);
  }
  await cdp.eval(`location.hash = '#/practice'; true`);
  await waitFor(
    `document.querySelectorAll('#practice-grid .practice-card.is-done').length === ${practiceBank.length}`,
    { timeout: 15_000, label: "completed practice cards" },
  );
  await sleep(300);
  await screenshot("practice-bank-complete.png");
  console.log(`  ${practiceBank.length} practice questions passed; main progress still ${afterPractice.progress.length}/${manifest.modules.length}.`);

  /* Timeout + interpreter recovery. */
  console.log("\nTesting the 12-second execution limit and worker recovery…");
  const basics = manifest.modules.find((module) => module.id === "01-basics");
  const basicsExercise = exercises.get("01-basics");
  await openModuleAndWaitRunner(basics);
  await setEditor("while True:\n    pass\n");
  await clickRun();
  const timeoutInfo = await waitForResult(45_000);
  if (!timeoutInfo.error || !timeoutInfo.error.includes("运行超时")) {
    throw new Error(`Expected a timeout error panel, got: ${JSON.stringify(timeoutInfo)}`);
  }
  console.log("  timeout stopped the worker and surfaced a friendly error.");
  await waitRunnerReady(420_000);
  const recoveryInfo = await runSolution(basics, basicsExercise);
  console.log(`  runner recovered and lesson code passed again: ${recoveryInfo.score}`);

  /* Resume: leave the page at a scrolled position, return home, remove the
     hash, reload, and expect the app to return to that module and scroll. */
  console.log("\nTesting resume-on-reload…");
  await cdp.eval(`window.scrollTo(0, Math.min(460, document.documentElement.scrollHeight - window.innerHeight - 8)); true`);
  await sleep(750);
  await cdp.eval(`document.querySelector('.nav-home').click(); true`);
  await waitFor(`!!document.querySelector('.home-view')`, { timeout: 15_000, label: "home after leaving lesson" });
  const savedBeforeReload = await stateSummary();
  if (savedBeforeReload.lastLocation?.moduleId !== "01-basics" || savedBeforeReload.lastLocation.scrollY < 80) {
    throw new Error(`Last location was not saved while leaving: ${JSON.stringify(savedBeforeReload.lastLocation)}`);
  }
  const expectedScroll = savedBeforeReload.lastLocation.scrollY;
  await cdp.eval(`history.replaceState(null, '', location.pathname + location.search); true`);
  await cdp.send("Page.reload", { ignoreCache: false });
  await waitFor(`!!document.querySelector('.module-view[data-module-id="01-basics"] .editor-input')`, {
    timeout: 45_000,
    label: "auto-resume into lesson 1",
  });
  await sleep(800);
  const resumeInfo = await cdp.eval(`(() => {
    const textarea = document.querySelector('.editor-input');
    const stored = JSON.parse(localStorage.getItem('mech-python-lab.v1') || 'null');
    const panel = document.querySelector('#result-panel');
    return {
      hash: location.hash,
      scrollY: window.scrollY,
      codeEndsWithPrint: textarea.value.trimEnd().endsWith('print(f"体积 {volume_cm3:.2f} cm³，质量 {mass_kg:.3f} kg，{decision}")'),
      completed: Object.keys(stored?.progress || {}).length,
      restoredScore: (panel?.querySelector('.score-badge')?.textContent || '').replace(/\\s+/g, ' ').trim(),
      toast: document.querySelector('.toast')?.innerText || '',
    };
  })()`);
  if (resumeInfo.hash !== "#/module/01-basics") {
    throw new Error(`Auto-resume did not navigate to lesson 1: ${resumeInfo.hash}`);
  }
  if (Math.abs(resumeInfo.scrollY - expectedScroll) > 40) {
    throw new Error(`Auto-resume scroll mismatch: saved ${expectedScroll}, got ${resumeInfo.scrollY}`);
  }
  if (!resumeInfo.codeEndsWithPrint) throw new Error("Saved editor code was not restored after reload.");
  if (resumeInfo.completed !== manifest.modules.length) throw new Error("Progress was lost after reload.");
  if (!/4\s*\/\s*4/.test(resumeInfo.restoredScore || "")) {
    throw new Error(`Last run result was not restored: ${resumeInfo.restoredScore}`);
  }
  console.log(
    `  resumed ${resumeInfo.hash} at y=${resumeInfo.scrollY} (saved ${expectedScroll}); restored code/progress/result.`,
  );

  await waitRunnerReady();
  await waitFor(`!document.querySelector('.toast.is-visible')`, {
    timeout: 6_000,
    interval: 300,
    label: "resume toast to clear",
  }).catch(() => {});

  /* Mobile layout. */
  console.log("\nChecking mobile layout…");
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 1,
    mobile: true,
    screenWidth: 390,
    screenHeight: 844,
  });
  await sleep(500);
  await cdp.eval(`window.scrollTo(0, 0); true`);
  const lessonOverflow = await cdp.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  if (lessonOverflow > 1) throw new Error(`Mobile lesson page overflows horizontally by ${lessonOverflow}px`);
  await cdp.eval(`document.querySelector('#lab').scrollIntoView({ block: 'start' }); true`);
  await sleep(250);
  await screenshot("lesson-mobile-lab.png");

  await cdp.eval(`location.hash = '#/home'; true`);
  await waitFor(`!!document.querySelector('.home-view')`, { timeout: 15_000, label: "mobile home" });
  await sleep(400);
  await cdp.eval(`window.scrollTo(0, 0); true`);
  const homeOverflow = await cdp.eval(`document.documentElement.scrollWidth - window.innerWidth`);
  if (homeOverflow > 1) throw new Error(`Mobile home page overflows horizontally by ${homeOverflow}px`);
  await screenshot("home-mobile.png");

  await cdp.eval(`document.querySelector('#menu-toggle').click(); true`);
  await waitFor(`document.querySelector('#sidebar')?.classList.contains('is-open') === true`, {
    timeout: 5_000,
    label: "mobile sidebar open",
  });
  await cdp.eval(`document.querySelector('#sidebar-backdrop').click(); true`);
  await waitFor(`document.querySelector('#sidebar')?.classList.contains('is-open') === false`, {
    timeout: 5_000,
    label: "mobile sidebar close",
  });
  console.log("  no horizontal overflow; mobile nav opens and closes.");

  const finalState = await stateSummary();
  if (finalState.snippets.length !== 1) throw new Error("Snippet was not persisted after reload.");
  if (finalState.notes.length !== 1) throw new Error("Note was not persisted after reload.");

  console.log("\n=== Browser E2E summary ===");
  for (const item of summary) {
    console.log(`  ${item.id}: ${item.score}${item.figures ? `, ${item.figures} figure(s)` : ""}`);
  }
  for (const item of practiceSummary) {
    console.log(`  practice/${item.id}: ${item.score}${item.figures ? `, ${item.figures} figure(s)` : ""}`);
  }
  console.log(`  modules completed: ${finalState.progress.length}/${manifest.modules.length}`);
  console.log(`  practice completed: ${finalState.practiceProgress.length}/${practiceBank.length}`);
  console.log(`  snippets: ${finalState.snippets.length}, notes: ${finalState.notes.length}`);
  console.log("BROWSER E2E PASS");
}

try {
  await main();
} catch (error) {
  console.error("\nBROWSER E2E FAIL");
  console.error(error);
  if (pageLogs.length) {
    console.error("Recent page logs:");
    console.error(pageLogs.slice(-12).join("\n"));
  }
  process.exitCode = 1;
} finally {
  try {
    await Promise.race([cdp?.send("Browser.close"), sleep(900)]);
  } catch {
    // Browser may already be closing.
  }
  try {
    ws?.close();
  } catch {
    // Ignore socket teardown errors.
  }
  await sleep(400);
  try {
    chrome?.kill();
  } catch {
    // Ignore process teardown errors.
  }
  if (server) await new Promise((resolve) => server.close(resolve));
  await sleep(300);
  await rm(PROFILE, { recursive: true, force: true }).catch(() => {});
}
