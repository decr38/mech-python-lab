import { CONFIG } from "./config.js";
import { LearningState } from "./state.js";
import { renderMarkdown } from "./markdown.js";
import { CodeEditor } from "./editor.js";
import { PythonRunner } from "./runner.js";
import {
  copyText,
  debounce,
  escapeHtml,
  formatDateTime,
  hashString,
  icon,
  qs,
  qsa,
  truncate,
} from "./utils.js";

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const state = new LearningState();
const courseState = {
  title: "机械生 Python 实验室",
  tagline: "",
  modules: [],
  byId: new Map(),
  dataFiles: [],
  outlinePath: "outline/outline.md",
  practiceMeta: null,
  practice: [],
  practiceRules: "",
  practiceError: null,
};
const contentCache = new Map();
let runner = null;
let runnerStatus = "loading";
let runnerMessage = "";
let storageWarned = false;
let justResumed = false;

const ui = {
  renderToken: 0,
  currentModuleId: null,
  currentPage: "home",
  module: null,
  exercise: null,
  editor: null,
  currentResult: null,
  currentFigures: [],
  figuresRestored: false,
  rendering: false,
  running: false,
  initialLoad: true,
  activeTab: "result",
  noteDirty: false,
  codeDirty: false,
  codebookPrefill: "",
  sidebarOpen: false,
};

let codeSaveTimer = null;
let pendingCodeSave = null;
let notesSaveTimer = null;
let pendingNoteSave = null;
let noteStatusResetTimer = null;

/* -------------------------------------------------------------------------- */
/* Bootstrap                                                                  */
/* -------------------------------------------------------------------------- */

async function bootstrap() {
  bindStaticEvents();
  bindDialogEvents();

  try {
    await loadCourse();
  } catch (error) {
    renderFatal(`课程目录加载失败：${error.message}`);
    return;
  }
  await loadPractice();
  if (courseState.practiceError) {
    showToast(`练习题库加载失败：${courseState.practiceError}`, { tone: "warn", duration: 5200 });
  }

  runner = new PythonRunner({
    indexUrl: CONFIG.PYODIDE_INDEX_URL,
    baseUrl: new URL("./", document.baseURI).href,
    dataFiles: courseState.dataFiles,
    timeouts: {
      init: CONFIG.INIT_TIMEOUT_MS,
      packages: CONFIG.PACKAGE_TIMEOUT_MS,
      execution: CONFIG.EXEC_TIMEOUT_MS,
    },
    onStatus: handleRunnerStatus,
  });
  runner.init().catch(() => {});

  renderSidebar();
  window.addEventListener("hashchange", handleHashChange);
  window.addEventListener("scroll", handleScroll, { passive: true });
  window.addEventListener("pagehide", commitEverything);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") commitEverything();
  });

  if (state.loadFailed) {
    showToast("读取本地学习记录失败，本次从空白记录开始。", { tone: "warn", duration: 5200 });
  }

  await initialRoute();
  ui.initialLoad = false;
}

async function loadCourse() {
  const response = await fetch(new URL("./content/course.json", document.baseURI), { cache: "no-cache" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const data = await response.json();
  if (!data || !Array.isArray(data.modules) || data.modules.length === 0) {
    throw new Error("课程清单格式不正确");
  }
  courseState.title = data.title || courseState.title;
  courseState.tagline = data.tagline || "";
  courseState.modules = data.modules;
  courseState.dataFiles = Array.isArray(data.dataFiles) ? data.dataFiles : [];
  courseState.outlinePath = data.outline || "outline/outline.md";
  courseState.practiceMeta = data.practice || null;
  courseState.byId = new Map(data.modules.map((module) => [module.id, module]));
}

async function loadPractice() {
  courseState.practice = [];
  courseState.practiceRules = "";
  courseState.practiceError = null;
  const meta = courseState.practiceMeta;
  if (meta) {
    try {
      const [bank, grading, rules] = await Promise.all([
        fetchJson(`content/${meta.bank}`),
        fetchJson(`content/${meta.grading}`),
        fetchText(`content/${meta.rules}`),
      ]);
      if (!Array.isArray(bank) || !grading || typeof grading !== "object") {
        throw new Error("题库或判分配置格式不正确");
      }
      const items = bank.map((question, index) => {
        const config = grading[question.id];
        if (!config || !Array.isArray(config.checks)) {
          throw new Error(`题目 ${question.id} 缺少判分配置`);
        }
        return {
          id: question.id,
          kind: "practice",
          label: `${question.difficulty}练习`,
          title: question.title,
          shortTitle: question.title,
          difficulty: question.difficulty,
          summary: question.scene,
          duration: config.minutes || "约 15 分钟",
          topics: [question.difficulty],
          order: index + 1,
          question,
          grading: config,
        };
      });
      courseState.practice = items;
      courseState.practiceRules = rules;
    } catch (error) {
      courseState.practiceError = error.message || "题库加载失败";
      courseState.practice = [];
    }
  }
  courseState.byId = new Map(
    [...courseState.modules, ...courseState.practice].map((item) => [item.id, item]),
  );
}

/* -------------------------------------------------------------------------- */
/* Runner status                                                              */
/* -------------------------------------------------------------------------- */

function handleRunnerStatus(status) {
  runnerStatus = status.state;
  runnerMessage = status.message || "";
  if (ui.running) {
    const detail = $("#running-detail");
    if (detail) detail.textContent = status.message || "正在运行…";
  }
  updateRuntimeChrome();
  updateRunButton();
  refreshEmptyHint();
}

function updateRuntimeChrome() {
  const button = $("#runtime-status");
  const label = $("#runtime-label");
  if (!button || !label) return;

  const labels = {
    idle: "Python 未加载",
    loading: "Python 加载中…",
    preparing: "准备运行库…",
    running: "运行中…",
    ready: "Python 就绪",
    failed: "加载失败 · 重试",
  };
  button.dataset.state = runnerStatus;
  label.textContent = labels[runnerStatus] || "Python";
  const message =
    runnerStatus === "failed"
      ? runnerMessage || "Python 环境加载失败。点击重试。"
      : runnerStatus === "ready"
        ? "Python 已在浏览器内就绪；代码不会上传。"
        : runnerMessage || "正在浏览器内准备 Python 环境…";
  button.title = message;
  button.setAttribute("aria-label", `${label.textContent}。${message}`);
}

function updateRunButton() {
  const button = $("#run-button");
  if (!button) return;

  const activeEnvironment = ["preparing", "running"].includes(runnerStatus);
  let label = "运行代码";
  let iconName = "play";
  let busy = false;
  let disabled = false;

  if (ui.running) {
    busy = true;
    disabled = true;
    label =
      runnerStatus === "preparing"
        ? "正在准备运行库…"
        : runnerStatus === "loading"
          ? "正在重启环境…"
          : "正在运行…";
  } else if (runnerStatus === "loading" || runnerStatus === "idle") {
    busy = true;
    disabled = true;
    label = "Python 加载中…";
  } else if (activeEnvironment) {
    busy = true;
    disabled = true;
    label = "正在运行…";
  } else if (runnerStatus === "failed") {
    iconName = "rotate";
    label = "重试 Python 环境";
  }

  button.disabled = disabled;
  button.setAttribute("aria-busy", busy ? "true" : "false");
  button.innerHTML = `${
    busy ? '<span class="button-spinner" aria-hidden="true"></span>' : icon(iconName)
  }<span>${label}</span>`;
}

async function retryRunner() {
  if (!runner) return false;
  if (runner.status === "failed" || runner.status === "idle") {
    try {
      await runner.init();
      return true;
    } catch {
      return false;
    }
  }
  return runner.status === "ready";
}

/* -------------------------------------------------------------------------- */
/* Routing                                                                    */
/* -------------------------------------------------------------------------- */

function modules() {
  return courseState.modules;
}

function practiceItems() {
  return courseState.practice;
}

function isPracticeModule(module) {
  return module?.kind === "practice";
}

function isItemDone(module) {
  if (!module) return false;
  return isPracticeModule(module)
    ? state.isPracticeComplete(module.id)
    : state.isComplete(module.id);
}

function moduleHref(module) {
  if (isPracticeModule(module)) {
    return `#/practice/${encodeURIComponent(module.id)}`;
  }
  return `#/module/${encodeURIComponent(module.id)}`;
}

function parseRoute() {
  const raw = window.location.hash.replace(/^#/, "");
  if (!raw || raw === "/") return { type: "auto" };
  if (raw === "/home") return { type: "home" };
  if (raw === "/outline") return { type: "outline" };
  if (raw === "/practice") return { type: "practice" };
  let match = raw.match(/^\/module\/([^/?#]+)$/);
  if (match) return { type: "module", id: decodeURIComponent(match[1]) };
  match = raw.match(/^\/practice\/([^/?#]+)$/);
  if (match) return { type: "practice-item", id: decodeURIComponent(match[1]) };
  return { type: "unknown" };
}

async function initialRoute() {
  const route = parseRoute();
  if (route.type === "auto") {
    const last = state.data.lastLocation;
    const lastModule = last ? courseState.byId.get(last.moduleId) : null;
    if (last && lastModule) {
      history.replaceState(null, "", moduleHref(lastModule));
      await showModule(lastModule.id, { scrollY: last.scrollY, resume: true });
    } else {
      await showHome();
    }
    return;
  }
  if (route.type === "module" || route.type === "practice-item") {
    const module = courseState.byId.get(route.id);
    const validKind = route.type === "practice-item"
      ? isPracticeModule(module)
      : module && !isPracticeModule(module);
    if (!validKind) {
      if (route.type === "practice-item") {
        history.replaceState(null, "", "#/practice");
        await showPracticeBank();
      } else {
        history.replaceState(null, "", "#/home");
        await showHome();
      }
      return;
    }
    const last = state.data.lastLocation;
    await showModule(module.id, { scrollY: last?.moduleId === module.id ? last.scrollY : 0 });
    return;
  }
  if (route.type === "home") {
    await showHome();
    return;
  }
  if (route.type === "outline") {
    await showOutline();
    return;
  }
  if (route.type === "practice") {
    await showPracticeBank();
    return;
  }
  history.replaceState(null, "", "#/home");
  await showHome();
}

async function handleHashChange() {
  const route = parseRoute();
  if (route.type === "module" || route.type === "practice-item") {
    const module = courseState.byId.get(route.id);
    const validKind = route.type === "practice-item"
      ? isPracticeModule(module)
      : module && !isPracticeModule(module);
    if (!validKind) {
      if (route.type === "practice-item") {
        history.replaceState(null, "", "#/practice");
        await showPracticeBank();
      } else {
        history.replaceState(null, "", "#/home");
        await showHome();
      }
      return;
    }
    await showModule(module.id, { scrollY: 0 });
    return;
  }
  if (route.type === "outline") {
    await showOutline();
    return;
  }
  if (route.type === "practice") {
    await showPracticeBank();
    return;
  }
  if (route.type === "home" || route.type === "unknown" || route.type === "auto") {
    if (route.type === "unknown") history.replaceState(null, "", "#/home");
    await showHome();
  }
}

function updateTopbarContext(context) {
  const node = $("#topbar-context");
  if (node) node.textContent = context;
}

function updateDocumentTitle(title) {
  document.title = title ? `${title} · 机械生 Python 实验室` : "机械生 Python 实验室";
}

/* -------------------------------------------------------------------------- */
/* Navigation preparation                                                     */
/* -------------------------------------------------------------------------- */

async function prepareForNavigation() {
  scrollSaveDebounced.cancel();
  flushCodeSave();
  flushNotesSave();
  if (ui.editor && ui.currentModuleId) {
    state.setLastLocation(ui.currentModuleId, window.scrollY);
    const ok = state.persist();
    if (!ok) reportStorageFailure();
  }
}

async function showHome() {
  const token = ++ui.renderToken;
  await prepareForNavigation();
  closeSidebar();
  ui.currentModuleId = null;
  ui.currentPage = "home";
  ui.module = null;
  ui.exercise = null;
  ui.editor = null;
  ui.currentResult = null;
  ui.currentFigures = [];
  ui.rendering = false;
  updateTopbarContext("学习路径");
  updateDocumentTitle("");
  renderHome();
  renderSidebar();
  window.scrollTo(0, 0);
  if (token !== ui.renderToken) return;
}

async function showOutline() {
  const token = ++ui.renderToken;
  await prepareForNavigation();
  closeSidebar();
  ui.currentPage = "outline";
  ui.currentModuleId = null;
  ui.module = null;
  ui.exercise = null;
  ui.editor = null;
  ui.currentResult = null;
  ui.currentFigures = [];
  ui.rendering = false;
  updateTopbarContext("课程大纲");
  updateDocumentTitle("课程大纲");
  renderSidebar();
  $("#view").innerHTML = `
    <div class="outline-view">
      <div class="module-topline">
        <nav class="breadcrumb" aria-label="面包屑">
          <a href="#/home">学习路径</a>
          <span aria-hidden="true">/</span>
          <span>课程大纲</span>
        </nav>
        <a class="jump-lab" href="#/practice">${icon("terminal")} 去做练习题</a>
      </div>
      <article class="outline-article markdown-body" id="outline-article">
        <div class="route-loading" role="status">
          <span class="spinner" aria-hidden="true"></span>
          <div><strong>正在打开课程大纲…</strong><p>11 节课程规划与当前上线模块</p></div>
        </div>
      </article>
    </div>`;
  window.scrollTo(0, 0);
  try {
    const markdown = await fetchText(`content/${courseState.outlinePath}`);
    if (token !== ui.renderToken) return;
    renderMarkdown($("#outline-article"), markdown);
  } catch (error) {
    if (token !== ui.renderToken) return;
    $("#outline-article").innerHTML = `
      <div class="route-error">
        <div class="route-error-mark">${icon("alert")}</div>
        <h1>课程大纲暂时打不开</h1>
        <p>${escapeHtml(error.message || "未知错误")}</p>
      </div>`;
  }
}

async function showPracticeBank() {
  const token = ++ui.renderToken;
  await prepareForNavigation();
  closeSidebar();
  ui.currentPage = "practice";
  ui.currentModuleId = null;
  ui.module = null;
  ui.exercise = null;
  ui.editor = null;
  ui.currentResult = null;
  ui.currentFigures = [];
  ui.rendering = false;
  updateTopbarContext("练习题库");
  updateDocumentTitle("练习题库");
  renderSidebar();
  window.scrollTo(0, 0);

  if (courseState.practiceError) {
    $("#view").innerHTML = `
      <div class="route-error">
        <div class="route-error-mark">${icon("alert")}</div>
        <h1>练习题库暂时打不开</h1>
        <p>${escapeHtml(courseState.practiceError)}</p>
        <div class="route-error-actions">
          <button class="btn btn-primary" type="button" data-action="retry-practice">重新加载</button>
          <a class="btn btn-quiet" href="#/home">回到学习路径</a>
        </div>
      </div>`;
    return;
  }

  const questions = practiceItems();
  const completed = questions.filter((item) => state.isPracticeComplete(item.id)).length;
  const counts = { 入门: 0, 基础: 0, 进阶: 0 };
  for (const item of questions) counts[item.difficulty] = (counts[item.difficulty] || 0) + 1;
  const cards = questions
    .map((item) => {
      const done = state.isPracticeComplete(item.id);
      return `
        <a class="module-card practice-card ${done ? "is-done" : ""}" href="${moduleHref(item)}">
          <div class="card-top">
            <span class="card-number">${String(item.order).padStart(2, "0")}</span>
            <span class="card-kind">${escapeHtml(item.difficulty)}</span>
            <span class="card-status ${done ? "is-done" : ""}">${
              done ? `${icon("check")} 已通过` : "未开始"
            }</span>
          </div>
          <h3>${escapeHtml(item.title)}</h3>
          <p class="card-summary">${escapeHtml(truncate(item.question.scene, 105))}</p>
          <div class="card-topics">
            <span class="topic-chip">${item.grading.checks.length} 项验收</span>
            <span class="topic-chip">${escapeHtml(item.difficulty)}</span>
          </div>
          <div class="card-foot">
            <span class="card-duration">${icon("clock")} ${escapeHtml(item.duration)}</span>
            <span class="card-go">开始练习 ${icon("arrow-right")}</span>
          </div>
        </a>`;
    })
    .join("");

  $("#view").innerHTML = `
    <div class="practice-bank">
      <section class="bank-hero" aria-labelledby="bank-title">
        <div class="bank-copy">
          <p class="hero-kicker"><span></span> PRACTICE BANK · 机械 Python 练习题库</p>
          <h1 id="bank-title">练习题库</h1>
          <p class="bank-lede">
            6 道来自尺寸检验、振动和拉伸试验的机械代码题。先读场景，再在右侧写代码；
            每题都有逐项判题、定位到行的报错反馈和折叠参考解。
          </p>
          <div class="bank-meta">
            <span>${icon("terminal")} 全部为代码题</span>
            <span>${icon("check")} 已通过 ${completed} / ${questions.length}</span>
            <a href="#/outline">按 11 节大纲查看学习路线 ${icon("arrow-right")}</a>
          </div>
        </div>
        <div class="bank-badges" aria-label="难度分布">
          <span><strong>${counts["入门"] || 0}</strong>入门</span>
          <span><strong>${counts["基础"] || 0}</strong>基础</span>
          <span><strong>${counts["进阶"] || 0}</strong>进阶</span>
        </div>
      </section>
      ${
        questions.length
          ? `<div class="module-grid practice-grid" id="practice-grid">${cards}</div>`
          : `<div class="route-error"><h1>题库暂时为空</h1><p>课程清单里还没有练习数据。</p></div>`
      }
      <section class="bank-rules markdown-body" id="bank-rules" aria-label="判题规则"></section>
    </div>`;
  if (token !== ui.renderToken) return;
  if (courseState.practiceRules) {
    renderMarkdown($("#bank-rules"), courseState.practiceRules);
  }
}

async function showModule(moduleId, { scrollY = 0, resume = false } = {}) {
  const token = ++ui.renderToken;
  const module = courseState.byId.get(moduleId);
  if (!module) {
    history.replaceState(null, "", "#/home");
    await showHome();
    return;
  }

  await prepareForNavigation();
  closeSidebar();
  ui.currentModuleId = module.id;
  ui.currentPage = null;
  ui.module = module;
  ui.exercise = null;
  ui.editor = null;
  ui.currentResult = null;
  ui.currentFigures = [];
  ui.rendering = true;
  justResumed = Boolean(resume);
  window.scrollTo(0, 0);
  const practice = isPracticeModule(module);
  updateTopbarContext(practice ? `练习题库 · ${module.difficulty}` : `${module.label} · ${module.shortTitle}`);
  updateDocumentTitle(practice ? `练习 · ${module.title}` : `${module.label} · ${module.shortTitle}`);
  renderSidebar();
  renderModuleLoading(module);

  let content;
  try {
    content = await loadModuleContent(module);
  } catch (error) {
    if (token !== ui.renderToken) return;
    ui.rendering = false;
    renderRouteError(module, error);
    return;
  }
  if (token !== ui.renderToken) return;

  ui.exercise = content.exercise;
  ui.rendering = false;
  mountModuleView(module, content.markdown, content.exercise);

  state.setLastLocation(module.id, scrollY);
  if (!state.persist()) reportStorageFailure();

  const targetScroll = Math.max(0, Number(scrollY) || 0);
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (token !== ui.renderToken) return;
      window.scrollTo(0, targetScroll);
      if (justResumed) {
        justResumed = false;
        showToast(`已回到上次位置：${module.label} · ${module.shortTitle}`, { tone: "success" });
      }
    });
  });
}

function escapePracticeText(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function buildPracticeMarkdown(module) {
  const question = module.question;
  const grading = module.grading;
  const lines = [
    `<p class="lesson-meta">练习题库 · ${escapePracticeText(module.difficulty)} · ${escapePracticeText(module.duration)} · 自动判题</p>`,
    "",
    `# ${escapePracticeText(question.title)}`,
    "",
    "## 机械场景",
    "",
    escapePracticeText(question.scene),
    "",
    "## 任务",
    "",
    escapePracticeText(question.task),
    "",
  ];
  if (grading.note) {
    lines.push(`> **自动验收要求**：${escapePracticeText(grading.note)}`, "");
  }
  lines.push(
    "## 判题会检查",
    "",
    grading.checks.map((check) => `- ${escapePracticeText(check.label)}`).join("\n"),
    "",
    "## 提示",
    "",
    question.hints.map((hint) => `- ${escapePracticeText(hint)}`).join("\n"),
    "",
    "## 常见错误",
    "",
    question.common_errors.map((error) => `- ${escapePracticeText(error)}`).join("\n"),
    "",
    "> 先自己写并运行一次；右侧实验区底部有折叠的参考解，判题结果会逐项显示。",
  );
  return lines.join("\n");
}

function buildPracticeExercise(module) {
  const question = module.question;
  const grading = module.grading;
  return {
    title: question.title,
    summary: grading.summary || "",
    packages: Array.isArray(grading.packages) ? grading.packages : [],
    starterCode: grading.starterCode || question.starter_code,
    solution: grading.solution || question.solution,
    checks: grading.checks,
  };
}

async function loadModuleContent(module) {
  if (contentCache.has(module.id)) return contentCache.get(module.id);
  if (isPracticeModule(module)) {
    if (!module.question || !module.grading) {
      throw new Error("练习题目或判分配置没有加载成功");
    }
    const content = {
      markdown: buildPracticeMarkdown(module),
      exercise: buildPracticeExercise(module),
    };
    if (!Array.isArray(content.exercise.checks)) {
      throw new Error("练习判分配置格式不正确");
    }
    contentCache.set(module.id, content);
    return content;
  }
  const [markdown, exercise] = await Promise.all([
    fetchText(`content/${module.file}`),
    fetchJson(`content/${module.exercise}`),
  ]);
  if (!exercise || !Array.isArray(exercise.checks)) {
    throw new Error("随堂任务的 JSON 格式不正确");
  }
  const content = { markdown, exercise };
  contentCache.set(module.id, content);
  return content;
}

async function fetchText(path) {
  const response = await fetch(new URL(path, document.baseURI), { cache: "no-cache" });
  if (!response.ok) throw new Error(`${path} 加载失败（HTTP ${response.status}）`);
  return response.text();
}

async function fetchJson(path) {
  const response = await fetch(new URL(path, document.baseURI), { cache: "no-cache" });
  if (!response.ok) throw new Error(`${path} 加载失败（HTTP ${response.status}）`);
  return response.json();
}

function renderModuleLoading(module) {
  $("#view").innerHTML = `
    <div class="route-loading" role="status">
      <span class="spinner" aria-hidden="true"></span>
      <div>
        <strong>正在打开${escapeHtml(module.label)}…</strong>
        <p>课程内容与随堂任务正在加载</p>
      </div>
    </div>`;
}

function renderRouteError(module, error) {
  $("#view").innerHTML = `
    <div class="route-error">
      <div class="route-error-mark">${icon("alert")}</div>
      <h1>${escapeHtml(module.label)}暂时打不开</h1>
      <p>${escapeHtml(error.message || "未知错误")}</p>
      <p class="route-error-hint">课程是纯静态文件。确认通过 HTTP 服务器打开本站（不是直接双击 index.html），然后重试。</p>
      <div class="route-error-actions">
        <button class="btn btn-primary" type="button" data-action="retry-route">${icon("rotate")} 重新加载</button>
        <a class="btn btn-quiet" href="#/home">返回学习路径</a>
      </div>
    </div>`;
}

function renderFatal(message) {
  $("#view").innerHTML = `
    <div class="route-error">
      <div class="route-error-mark">${icon("alert")}</div>
      <h1>网站暂时不可用</h1>
      <p>${escapeHtml(message)}</p>
      <p class="route-error-hint">确认通过 HTTP 服务器打开本站，并检查 content/course.json 是否存在。</p>
      <div class="route-error-actions">
        <button class="btn btn-primary" type="button" data-action="reload-page">${icon("rotate")} 重新加载</button>
      </div>
    </div>`;
}

/* -------------------------------------------------------------------------- */
/* Sidebar                                                                    */
/* -------------------------------------------------------------------------- */

function renderSidebar() {
  const nav = $("#course-nav");
  if (!nav) return;
  const all = modules();
  const completed = all.filter((module) => state.isComplete(module.id)).length;
  const percent = all.length ? Math.round((completed / all.length) * 100) : 0;
  const next = all.find((module) => !state.isComplete(module.id));

  const progressText = `${completed} / ${all.length}`;
  const progressTextNode = $("#sidebar-progress-text");
  if (progressTextNode) progressTextNode.textContent = progressText;
  const fill = $("#sidebar-progress-fill");
  if (fill) fill.style.width = `${percent}%`;
  const bar = $("#sidebar-progress-bar");
  if (bar) {
    bar.setAttribute("aria-valuenow", String(percent));
    bar.setAttribute("aria-label", `学习进度 ${percent}%`);
  }
  const hint = $("#sidebar-next-hint");
  if (hint) {
    if (!next) hint.textContent = all.length ? "全部完成，可以回来复习或重跑项目" : "课程加载中";
    else if (completed === 0) hint.textContent = "从第 1 课开始";
    else hint.textContent = `下一站：${next.label} · ${next.shortTitle}`;
  }

  const items = all
    .map((module, index) => {
      const isCurrent = module.id === ui.currentModuleId;
      const done = state.isComplete(module.id);
      const number = String(index + 1).padStart(2, "0");
      const tag = module.kind === "project" ? "项目" : "课程";
      const stateIcon = done ? icon("check") : isCurrent ? icon("arrow-right") : "";
      return `
        <li>
          <a class="nav-item ${module.kind === "project" ? "is-project" : ""} ${isCurrent ? "is-current" : ""} ${
            done ? "is-done" : ""
          }" href="${moduleHref(module)}" ${isCurrent ? 'aria-current="page"' : ""}>
            <span class="nav-index">${number}</span>
            <span class="nav-copy">
              <span class="nav-label">${escapeHtml(module.label)} <em>${tag}</em></span>
              <span class="nav-title">${escapeHtml(module.shortTitle)}</span>
            </span>
            <span class="nav-marker" aria-hidden="true">${stateIcon}</span>
          </a>
        </li>`;
    })
    .join("");

  const homeActive = ui.currentPage === "home";
  const outlineActive = ui.currentPage === "outline";
  const currentItem = ui.currentModuleId ? courseState.byId.get(ui.currentModuleId) : null;
  const bankActive = ui.currentPage === "practice" || isPracticeModule(currentItem);

  nav.innerHTML = `
    <a class="nav-home ${homeActive ? "is-current" : ""}" href="#/home" ${
      homeActive ? 'aria-current="page"' : ""
    }>
      <span class="nav-home-icon">${icon("book")}</span>
      <span>学习总览</span>
      <span class="nav-marker" aria-hidden="true">${icon("chevron-right")}</span>
    </a>
    <p class="nav-kicker">学习路径</p>
    <ol class="nav-list">${items}</ol>
    <div class="sidebar-utility">
      <p class="nav-kicker">拓展</p>
      <a class="nav-utility ${outlineActive ? "is-current" : ""}" href="#/outline" ${
        outlineActive ? 'aria-current="page"' : ""
      }>
        <span class="nav-utility-icon">${icon("book")}</span>
        <span>课程大纲</span>
        <span class="nav-marker" aria-hidden="true">${icon("chevron-right")}</span>
      </a>
      <a class="nav-utility ${bankActive ? "is-current" : ""}" href="#/practice" ${
        bankActive ? 'aria-current="page"' : ""
      }>
        <span class="nav-utility-icon">${icon("terminal")}</span>
        <span>练习题库</span>
        <span class="utility-meta">${practiceItems().length} 题</span>
      </a>
    </div>`;
}

function openSidebar() {
  ui.sidebarOpen = true;
  $("#sidebar")?.classList.add("is-open");
  document.body.classList.add("sidebar-open");
  const backdrop = $("#sidebar-backdrop");
  if (backdrop) backdrop.hidden = false;
  const toggle = $("#menu-toggle");
  toggle?.setAttribute("aria-expanded", "true");
}

function closeSidebar() {
  if (!ui.sidebarOpen) return;
  ui.sidebarOpen = false;
  $("#sidebar")?.classList.remove("is-open");
  document.body.classList.remove("sidebar-open");
  const backdrop = $("#sidebar-backdrop");
  if (backdrop) backdrop.hidden = true;
  const toggle = $("#menu-toggle");
  toggle?.setAttribute("aria-expanded", "false");
}

/* -------------------------------------------------------------------------- */
/* Home                                                                       */
/* -------------------------------------------------------------------------- */

function renderHome() {
  const all = modules();
  const completed = all.filter((module) => state.isComplete(module.id)).length;
  const percent = all.length ? Math.round((completed / all.length) * 100) : 0;
  const firstIncomplete = all.find((module) => !state.isComplete(module.id));
  const allDone = Boolean(all.length) && !firstIncomplete;
  const project = all.find((module) => module.kind === "project");
  const primaryTarget = allDone ? project || all[all.length - 1] : firstIncomplete || all[0];

  let primaryLabel = "从第 1 课开始";
  if (allDone) primaryLabel = "再跑一遍综合项目";
  else if (completed > 0) primaryLabel = `继续：${primaryTarget.label}`;

  const lastModule = state.data.lastLocation ? courseState.byId.get(state.data.lastLocation.moduleId) : null;
  const showResumeLink =
    lastModule &&
    !isItemDone(lastModule) &&
    (!primaryTarget || lastModule.id !== primaryTarget.id);

  const cards = all
    .map((module, index) => {
      const done = state.isComplete(module.id);
      const number = String(index + 1).padStart(2, "0");
      const topics = (module.topics || [])
        .map((topic) => `<span class="topic-chip">${escapeHtml(topic)}</span>`)
        .join("");
      return `
        <a class="module-card ${module.kind === "project" ? "is-project" : ""} ${done ? "is-done" : ""}" href="${moduleHref(module)}">
          <div class="card-top">
            <span class="card-number">${module.kind === "project" ? "★" : number}</span>
            <span class="card-kind">${escapeHtml(module.label)}</span>
            <span class="card-status ${done ? "is-done" : ""}">${
              done ? `${icon("check")} 已完成` : "未开始"
            }</span>
          </div>
          <h3>${escapeHtml(module.title)}</h3>
          <p class="card-summary">${escapeHtml(module.summary)}</p>
          <div class="card-topics">${topics}</div>
          <div class="card-foot">
            <span class="card-duration">${icon("clock")} ${escapeHtml(module.duration)}</span>
            <span class="card-go">打开${module.kind === "project" ? "项目" : "课程"} ${icon("arrow-right")}</span>
          </div>
        </a>`;
    })
    .join("");

  $("#view").innerHTML = `
    <div class="home-view">
      <section class="hero" aria-labelledby="hero-title">
        <div class="hero-copy">
          <p class="hero-kicker"><span></span> 机械专业本科生的 Python 自学站</p>
          <h1 id="hero-title">
            <span class="hero-line">不学完整个 Python，</span>
            <span class="hero-line"><em>只学机械现场</em></span>
            <span class="hero-line">够用的那部分。</span>
          </h1>
          <p class="hero-lede">
            把一根圆钢、一批孔径、一段振动信号和一条拉伸曲线，交给你的代码。
            五节核心课加一个完整项目，练习读表、算指标、画图和改脚本——打开浏览器就能写、能跑、能拿到行级反馈。
          </p>
          <div class="hero-actions">
            <a class="btn btn-primary btn-large" href="${moduleHref(primaryTarget)}">
              ${icon("play")} ${escapeHtml(primaryLabel)}
            </a>
            ${
              project && primaryTarget?.id !== project.id
                ? `<a class="btn btn-quiet btn-large" href="${moduleHref(project)}">直接做拉伸项目 ${icon("arrow-right")}</a>`
                : ""
            }
          </div>
          <div class="hero-meta">
            ${
              showResumeLink
                ? `<a class="resume-link" href="${moduleHref(lastModule)}">${icon("pin")} 上次停在这里：${escapeHtml(
                    lastModule.label,
                  )} · ${escapeHtml(lastModule.shortTitle)}</a>`
                : `<span class="hero-meta-note">${icon("terminal")} 在浏览器里运行，代码不会被上传</span>`
            }
          </div>
          <div class="hero-quicklinks">
            <a href="#/outline">${icon("book")} 11 节课程大纲</a>
            <a href="#/practice">${icon("terminal")} ${practiceItems().length} 道自动判题练习</a>
          </div>
          <div class="hero-progress">
            <div class="hero-progress-head">
              <span>你的学习进度</span>
              <strong>${completed} / ${all.length}</strong>
            </div>
            <div class="progress-track progress-track-light" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}" aria-label="学习进度 ${percent}%">
              <span style="width:${percent}%"></span>
            </div>
            <p>${allDone ? "六个模块全部完成。接下来可以换一批自己的数据重跑项目。" : "每通过一课的随堂任务，进度会自动保存在当前浏览器。"}</p>
          </div>
        </div>

        <div class="hero-visual" aria-hidden="true">
          <div class="blueprint-card">
            <div class="blueprint-head">
              <span>TENSILE TEST · SPECIMEN S1</span>
              <span>45 STEEL</span>
            </div>
            <svg viewBox="0 0 500 390" role="presentation">
              <defs>
                <pattern id="bp-grid" width="20" height="20" patternUnits="userSpaceOnUse">
                  <path d="M20 0H0V20" fill="none" stroke="#d8cebb" stroke-width=".65" />
                </pattern>
                <marker id="arrow-orange" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M0 0 10 5 0 10Z" fill="#e35b2d" />
                </marker>
              </defs>
              <rect x="18" y="18" width="464" height="354" rx="10" fill="url(#bp-grid)" opacity=".75" />
              <g fill="none" stroke="#17212b" stroke-linecap="round" stroke-linejoin="round">
                <path d="M70 88H128L164 105H336L372 88H430V148H372L336 131H164L128 148H70Z" fill="#fbf7ec" stroke-width="2.5" />
                <circle cx="87" cy="118" r="5" stroke-width="1.4" />
                <circle cx="413" cy="118" r="5" stroke-width="1.4" />
                <path d="M188 132V150M312 132V150" stroke="#e35b2d" stroke-width="1.4" />
                <path d="M188 146H312" stroke="#e35b2d" stroke-width="1.5" marker-start="url(#arrow-orange)" marker-end="url(#arrow-orange)" />
              </g>
              <text x="250" y="79" text-anchor="middle" class="svg-small">d0 = 10 mm</text>
              <text x="250" y="174" text-anchor="middle" class="svg-label">L0 = 50 mm</text>
              <text x="250" y="52" text-anchor="middle" class="svg-eyebrow">DOG-BONE SPECIMEN · ENGINEERING DRAWING</text>

              <g>
                <path d="M100 332H432" fill="none" stroke="#17212b" stroke-width="2" />
                <path d="M100 332V232" fill="none" stroke="#17212b" stroke-width="2" />
                <path d="M100 332L432 332M100 332L100 232" fill="none" stroke="#17212b" stroke-width="2" />
                <path d="M104 229H128M104 251H122M104 273H128M104 295H122M104 317H128" fill="none" stroke="#17212b" stroke-width="1" opacity=".5" />
                <path d="M126 205V232" fill="none" stroke="#17212b" stroke-width="1" opacity=".35" />
              </g>
              <path d="M108 327L190 268Q202 258 220 253Q258 240 300 232Q332 225 355 229Q377 233 397 255L421 291" fill="none" stroke="#e35b2d" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" />
              <circle cx="355" cy="229" r="6.5" fill="#0f6b66" stroke="#fbf7ec" stroke-width="2.5" />
              <text x="365" y="224" class="svg-label">Rm</text>
              <text x="145" y="273" class="svg-small" transform="rotate(-36 145 273)">E</text>
              <text x="104" y="218" class="svg-eyebrow">ENGINEERING STRESS–STRAIN</text>
              <text x="432" y="356" text-anchor="end" class="svg-small">ε</text>
              <text x="88" y="259" text-anchor="end" class="svg-small">σ</text>
              <g fill="none" stroke="#0f6b66" stroke-width="1.3" opacity=".8">
                <path d="M350 238L342 266" />
                <circle cx="342" cy="266" r="2.5" fill="#0f6b66" />
              </g>
              <text x="250" y="358" text-anchor="middle" class="svg-eyebrow">FROM SPECIMEN TO DATA</text>
            </svg>
            <div class="blueprint-foot">
              <span>FIG. 01</span>
              <span>手工计算 → Python 复算 → 可复现</span>
            </div>
          </div>
          <span class="hero-chip chip-formula">σ = F / A₀</span>
          <span class="hero-chip chip-runs">runs in your browser</span>
        </div>
      </section>

      <section class="home-section" aria-labelledby="roadmap-title">
        <div class="section-heading">
          <div>
            <p class="section-kicker">ROADMAP / 6 MODULES</p>
            <h2 id="roadmap-title">从一条公式，到一份能交的报告</h2>
          </div>
          <p class="section-desc">主路径只有三步：环境与最小语法 → numpy / pandas / matplotlib → 机械数据处理项目。每一课都配一个动手任务。</p>
        </div>
        <div class="module-grid">${cards}</div>
      </section>

      <section class="scope-section" aria-label="学习边界">
        <div class="scope-card scope-yes">
          <p class="section-kicker">学完你能</p>
          <h2>把一份原始数据，变成能解释的结果</h2>
          <ul class="scope-list">
            <li>${icon("check")} 读入 CSV / Excel，先看形状、列名和缺失值，再动手计算</li>
            <li>${icon("check")} 用数组和表批量算均值、样本标准差、合格率与 Cpk</li>
            <li>${icon("check")} 画能读的图：坐标轴、单位、图例、峰值标记一个不少</li>
            <li>${icon("check")} 写小脚本，把“读数据 → 算指标 → 画图 → 导出”串成流水线</li>
            <li>${icon("check")} 看懂 AI 生成的代码，知道先检查变量名、单位、列名和缩进</li>
          </ul>
        </div>
        <div class="scope-card scope-no">
          <p class="section-kicker">这个版本刻意不教</p>
          <h2>先够用，再完整</h2>
          <div class="scope-tags">
            <span>面向对象</span><span>装饰器</span><span>多线程</span><span>算法竞赛</span><span>Web 后端</span><span>数据库</span>
          </div>
          <p>它们不是不重要，只是不会出现在你的第一份机械数据处理脚本里。等你能独立跑通项目，再按需要补。</p>
        </div>
      </section>

      <section class="home-section how-section" aria-labelledby="how-title">
        <div class="section-heading">
          <div>
            <p class="section-kicker">HOW IT WORKS</p>
            <h2 id="how-title">读一点，马上动手，再拿反馈</h2>
          </div>
        </div>
        <ol class="steps-grid">
          <li class="step-card">
            <span class="step-number">01</span>
            <h3>先读一个机械问题</h3>
            <p>每课都从零件尺寸、公差、检验记录或试验曲线出发，只讲解决问题够用的语法。</p>
          </li>
          <li class="step-card">
            <span class="step-number">02</span>
            <h3>在右侧把代码跑起来</h3>
            <p>Pyodide 在浏览器里运行 Python。写错会报错到行，死循环超过 12 秒会被强制停止。</p>
          </li>
          <li class="step-card">
            <span class="step-number">03</span>
            <h3>按验收项补齐细节</h3>
            <p>变量、输出、图表、文件分别检查。全部通过自动完成，进度、代码和笔记只保存在你的浏览器。</p>
          </li>
        </ol>
      </section>

      <section class="closing-strip" aria-label="学习建议">
        <p class="closing-quote">“先把问题算对，再让代码变漂亮。”</p>
        <p>遇到报错不要关页面——先读行号和提示，再改一个地方，重新运行。</p>
      </section>
    </div>`;
}

/* -------------------------------------------------------------------------- */
/* Module view                                                                */
/* -------------------------------------------------------------------------- */

function mountModuleView(module, markdown, exercise) {
  const prev = previousModule(module.id);
  const next = nextModule(module.id);
  const practice = isPracticeModule(module);
  const rootHref = practice ? "#/practice" : "#/home";
  const rootLabel = practice ? "练习题库" : "学习路径";
  const taskLabel = practice ? "练习判题" : "随堂任务";
  const jumpLabel = practice ? "跳到作答区" : "跳到随堂任务";
  const notesLabel = practice ? "本题笔记" : "本课笔记";
  const prevKicker = practice ? "上一题" : "上一站";
  const nextKicker = practice ? "下一题" : "下一站";
  const endHref = practice ? "#/practice" : "#/home";
  const endKicker = practice ? "全部练习" : "全部模块";
  const endLabel = practice ? "回到练习题库" : "回到学习路径";
  const view = $("#view");
  view.innerHTML = `
    <div class="module-view ${practice ? "practice-view" : ""}" data-module-id="${escapeHtml(module.id)}">
      <div class="module-topline">
        <nav class="breadcrumb" aria-label="面包屑">
          <a href="${rootHref}">${rootLabel}</a>
          <span aria-hidden="true">/</span>
          <span>${escapeHtml(practice ? module.difficulty : module.label)}</span>
        </nav>
        <button class="jump-lab" type="button" data-action="scroll-to-lab">
          ${icon("terminal")} ${jumpLabel}
        </button>
      </div>

      <div class="lesson-layout">
        <article class="lesson-article markdown-body ${practice ? "practice-article" : ""}" id="lesson-article"></article>

        <section class="lab-card" id="lab" aria-labelledby="lab-title">
          <header class="lab-header">
            <div>
              <p class="eyebrow">${icon("terminal")} ${taskLabel}</p>
              <h2 id="lab-title">${escapeHtml(exercise.title || "动手任务")}</h2>
            </div>
            <span class="lab-count">${exercise.checks.length} 项验收</span>
          </header>
          <div class="lab-body">
            <p class="task-brief">${escapeHtml(exercise.summary || "")}</p>

            <div id="editor-host"></div>

            <div class="editor-actions">
              <button class="btn btn-primary run-button" id="run-button" type="button" data-action="run-code">
                ${icon("play")}<span>运行代码</span>
              </button>
              <button class="btn btn-quiet btn-small" type="button" data-action="reset-code">
                ${icon("rotate")} 重置
              </button>
              <button class="btn btn-quiet btn-small" type="button" data-action="save-snippet">
                ${icon("bookmark")} 存为片段
              </button>
            </div>
            <p class="lab-limits">
              <span>${icon("clock")} 单次最长 ${Math.round(CONFIG.EXEC_TIMEOUT_MS / 1000)} 秒</span>
              <span>Ctrl / ⌘ + Enter 运行</span>
              <span>输出上限 ${CONFIG.OUTPUT_LIMIT.toLocaleString("en-US")} 字符</span>
            </p>

            <div class="lab-tabs" role="tablist" aria-label="任务面板">
              <button class="lab-tab is-active" id="tab-result" type="button" role="tab" aria-selected="true" aria-controls="result-panel" data-action="switch-tab" data-tab="result">
                输出与批改
              </button>
              <button class="lab-tab" id="tab-notes" type="button" role="tab" aria-selected="false" aria-controls="notes-panel" data-action="switch-tab" data-tab="notes">
                ${notesLabel} <span class="tab-dot" id="note-indicator" hidden></span>
              </button>
              <span class="tab-meta">${exercise.checks.length} 项验收</span>
            </div>

            <div class="stale-note" id="stale-note" hidden>
              ${icon("alert")} 代码在运行后有修改，下面显示的是上一次的结果。重新运行即可更新。
            </div>

            <div class="lab-panel" id="result-panel" role="tabpanel" aria-labelledby="tab-result"></div>

            <div class="lab-panel" id="notes-panel" role="tabpanel" aria-labelledby="tab-notes" hidden>
              <label class="sr-only" for="notes-input">${notesLabel}</label>
              <textarea class="notes-input" id="notes-input" placeholder="记下你的理解、踩过的坑、下次想试的改法……"></textarea>
              <div class="notes-foot">
                <span id="notes-save-status">自动保存到当前浏览器</span>
                <span>${icon("note")} 只在这台设备可见</span>
              </div>
            </div>

            <details class="solution-details">
              <summary>
                <span>卡住了？查看参考解</span>
                <span class="summary-hint">建议先跑一次、看一眼报错</span>
              </summary>
              <div class="solution-body">
                <div class="solution-toolbar">
                  <span>参考解</span>
                  <button class="mini-button" type="button" data-action="copy-solution">${icon("copy")} 复制</button>
                </div>
                <pre><code id="solution-code" class="language-python"></code></pre>
              </div>
            </details>
          </div>
        </section>
      </div>

      <nav class="module-pager" aria-label="${practice ? "练习翻页" : "课程翻页"}">
        ${
          prev
            ? `<a class="pager-link pager-prev" href="${moduleHref(prev)}"><span>${prevKicker}</span><strong>${icon(
                "arrow-right",
              )} ${escapeHtml(practice ? prev.shortTitle : `${prev.label} · ${prev.shortTitle}`)}</strong></a>`
            : `<span></span>`
        }
        ${
          next
            ? `<a class="pager-link pager-next" href="${moduleHref(next)}"><span>${nextKicker}</span><strong>${escapeHtml(
                practice ? next.shortTitle : `${next.label} · ${next.shortTitle}`,
              )} ${icon("arrow-right")}</strong></a>`
            : `<a class="pager-link pager-next" href="${endHref}"><span>${endKicker}</span><strong>${endLabel} ${icon(
                "arrow-right",
              )}</strong></a>`
        }
      </nav>
    </div>`;

  const article = $("#lesson-article");
  renderMarkdown(article, markdown);

  const solutionEl = $("#solution-code");
  if (solutionEl) solutionEl.textContent = exercise.solution || "";

  const submission = state.getSubmission(module.id) || {};
  const initialCode = typeof submission.code === "string" ? submission.code : exercise.starterCode || "";
  const notesInput = $("#notes-input");
  const existingNote = state.getNote(module.id);
  if (notesInput) notesInput.value = existingNote;
  updateNoteIndicator();
  setNotesStatus(existingNote ? "已从本地恢复" : "自动保存到当前浏览器");

  ui.currentResult = null;
  ui.currentFigures = [];
  ui.figuresRestored = false;
  ui.activeTab = "result";

  ui.editor = new CodeEditor({
    host: $("#editor-host"),
    value: initialCode,
    ariaLabel: `${module.label} ${exercise.title || "随堂任务"} 代码编辑器`,
    onChange: handleEditorChange,
    onRun: runCurrent,
  });

  if (existingNote.trim()) {
    const noteIndicator = $("#note-indicator");
    if (noteIndicator) noteIndicator.hidden = false;
  }

  const storedResult = submission.lastResult;
  if (storedResult && typeof storedResult === "object") {
    ui.currentResult = { ...storedResult, figures: [] };
    ui.figuresRestored = true;
    renderResult(ui.currentResult, { restored: true });
  } else {
    renderEmptyResult();
  }
  updateStaleNotice();
  updateRuntimeChrome();
  updateRunButton();
}

function previousModule(id) {
  const module = courseState.byId.get(id);
  const list = isPracticeModule(module) ? practiceItems() : modules();
  const index = list.findIndex((item) => item.id === id);
  return index > 0 ? list[index - 1] : null;
}

function nextModule(id) {
  const module = courseState.byId.get(id);
  const list = isPracticeModule(module) ? practiceItems() : modules();
  const index = list.findIndex((item) => item.id === id);
  return index >= 0 && index < list.length - 1 ? list[index + 1] : null;
}

/* -------------------------------------------------------------------------- */
/* Editor / notes autosave                                                    */
/* -------------------------------------------------------------------------- */

function handleEditorChange(value) {
  if (!ui.currentModuleId) return;
  pendingCodeSave = { moduleId: ui.currentModuleId, value };
  ui.codeDirty = true;
  clearTimeout(codeSaveTimer);
  codeSaveTimer = setTimeout(() => {
    if (!pendingCodeSave) return;
    state.saveCode(pendingCodeSave.moduleId, pendingCodeSave.value);
    pendingCodeSave = null;
    ui.codeDirty = false;
    if (!state.persist()) reportStorageFailure();
  }, 420);
  updateStaleNotice();
}

function flushCodeSave() {
  clearTimeout(codeSaveTimer);
  codeSaveTimer = null;
  if (!pendingCodeSave) return;
  state.saveCode(pendingCodeSave.moduleId, pendingCodeSave.value);
  pendingCodeSave = null;
  ui.codeDirty = false;
}

function handleNoteInput(value) {
  if (!ui.currentModuleId) return;
  pendingNoteSave = { moduleId: ui.currentModuleId, value };
  ui.noteDirty = true;
  updateNoteIndicator();
  setNotesStatus("正在保存…");
  clearTimeout(notesSaveTimer);
  notesSaveTimer = setTimeout(() => {
    if (!pendingNoteSave) return;
    state.setNote(pendingNoteSave.moduleId, pendingNoteSave.value);
    pendingNoteSave = null;
    ui.noteDirty = false;
    if (!state.persist()) reportStorageFailure();
    setNotesStatus(`已保存 ${formatDateTime(new Date().toISOString())}`);
  }, 420);
}

function flushNotesSave() {
  clearTimeout(notesSaveTimer);
  notesSaveTimer = null;
  if (!pendingNoteSave) return;
  state.setNote(pendingNoteSave.moduleId, pendingNoteSave.value);
  pendingNoteSave = null;
  ui.noteDirty = false;
}

function updateNoteIndicator() {
  const indicator = $("#note-indicator");
  const notesInput = $("#notes-input");
  if (!indicator || !notesInput) return;
  indicator.hidden = !notesInput.value.trim();
}

function setNotesStatus(text) {
  const node = $("#notes-save-status");
  if (!node) return;
  node.textContent = text;
}

function commitEverything() {
  scrollSaveDebounced.cancel();
  flushCodeSave();
  flushNotesSave();
  if (ui.editor && ui.currentModuleId) {
    state.setLastLocation(ui.currentModuleId, window.scrollY);
  }
  if (!state.persist()) reportStorageFailure();
}

function reportStorageFailure() {
  if (storageWarned) return;
  storageWarned = true;
  showToast("浏览器存储不可用或已满，本次记录可能无法长期保存。", { tone: "warn", duration: 6000 });
}

const scrollSaveDebounced = debounce(
  () => {
    if (!ui.currentModuleId || !ui.editor) return;
    state.setLastLocation(ui.currentModuleId, window.scrollY);
    if (!state.persist()) reportStorageFailure();
  },
  450,
);

function handleScroll() {
  if (ui.currentModuleId && ui.editor) scrollSaveDebounced();
}

/* -------------------------------------------------------------------------- */
/* Running code                                                               */
/* -------------------------------------------------------------------------- */

async function runCurrent() {
  if (!ui.exercise || !ui.editor || ui.running) return;

  if (runnerStatus === "failed" || !runner || runner.status === "failed" || runner.status === "idle") {
    const ok = await retryRunner();
    if (ok) showToast("Python 环境已恢复，再点一次“运行代码”。", { tone: "success" });
    return;
  }
  if (runnerStatus !== "ready" || runner.status !== "ready") {
    showToast("Python 环境还在加载，请稍候。", { tone: "info" });
    return;
  }

  const moduleId = ui.currentModuleId;
  const activeModule = ui.module;
  const practice = isPracticeModule(activeModule);
  const code = ui.editor.getValue();
  const exercise = ui.exercise;
  const checks = exercise.checks || [];
  const packages = exercise.packages || [];

  clearTimeout(codeSaveTimer);
  codeSaveTimer = null;
  pendingCodeSave = null;
  state.saveCode(moduleId, code);
  if (!state.persist()) reportStorageFailure();

  switchLabTab("result");
  ui.running = true;
  showRunningResult();
  updateRunButton();

  try {
    const result = await runner.run({ code, checks, packages });
    if (ui.currentModuleId !== moduleId) return;

    const normalized = {
      ...result,
      checks: Array.isArray(result.checks) ? result.checks : [],
      figures: Array.isArray(result.figures) ? result.figures : [],
    };
    ui.currentResult = normalized;
    ui.currentFigures = normalized.figures;
    ui.figuresRestored = false;

    state.saveRun(
      moduleId,
      code,
      normalized,
      Number(normalized.passed) || 0,
      Number(normalized.total) || checks.length,
      normalized.checks,
    );
    let newlyCompleted = false;
    if (normalized.status === "success" && normalized.all_passed) {
      newlyCompleted = practice
        ? state.markPracticeComplete(moduleId)
        : state.markComplete(moduleId);
    }
    if (!state.persist()) reportStorageFailure();
    renderResult(normalized);
    updateStaleNotice();
    renderSidebar();
    if (newlyCompleted) {
      showToast(
        normalized.all_passed
          ? practice
            ? `练习“${activeModule.title}”通过，练习记录已保存。`
            : `${exercisesLabel(moduleId)}完成，进度已保存。`
          : `${exercisesLabel(moduleId)}已完成。`,
        { tone: "success" },
      );
    }
  } catch (error) {
    if (ui.currentModuleId !== moduleId) return;
    renderEnvironmentError(error, exercise);
  } finally {
    ui.running = false;
    updateRunButton();
    updateRuntimeChrome();
  }
}

function exercisesLabel(moduleId) {
  const module = courseState.byId.get(moduleId);
  return module?.kind === "project" ? "综合项目" : module?.label || "任务";
}

function showRunningResult() {
  const panel = $("#result-panel");
  if (!panel) return;
  panel.innerHTML = `
    <div class="result-running" role="status">
      <span class="spinner" aria-hidden="true"></span>
      <div>
        <strong>正在运行…</strong>
        <p id="running-detail">准备在浏览器内执行代码。</p>
      </div>
    </div>`;
  switchLabTab("result");
}

function emptyHintText() {
  const count = ui.exercise?.checks?.length || 0;
  if (runnerStatus === "loading" || runnerStatus === "idle") {
    return "Python 内核需要联网下载，首次通常要几十秒，慢网可能要等 1–2 分钟；运行按钮会在就绪后可用。";
  }
  if (runnerStatus === "failed") {
    return "Python 环境加载失败。点击右上角状态或运行按钮重新加载。";
  }
  return `点击“运行代码”后，这里会显示输出、图像和逐项批改（共 ${count} 项验收）。`;
}

function renderEmptyResult() {
  const panel = $("#result-panel");
  if (!panel) return;
  panel.innerHTML = `
    <div class="result-empty">
      <div class="empty-mark" aria-hidden="true">${icon("terminal")}</div>
      <p>写几行，跑一下。</p>
      <p class="empty-sub" id="empty-state-hint">${escapeHtml(emptyHintText())}</p>
    </div>`;
}

function refreshEmptyHint() {
  const hint = $("#empty-state-hint");
  if (!hint) return;
  hint.textContent = emptyHintText();
}

function renderEnvironmentError(error, exercise) {
  const code = error.code || "runner-error";
  const hint =
    code === "timeout"
      ? "运行超时会被强制停止。检查是否有死循环、过大的循环，或一次生成了过大的数据。"
      : code === "package-timeout" || code === "packages"
        ? "这通常是网络或 CDN 的问题，不是代码语法错误。稍后重试；如果一直失败，可以检查网络或更换 config.js 里的 Pyodide 镜像。"
        : "这不是代码语法错误。检查网络连接后重试；你的代码没有被上传，环境恢复后可以从当前编辑器继续。";
  const synthetic = {
    status: "runtime_error",
    stdout: "",
    stderr: "",
    figures: [],
    checks: [],
    passed: 0,
    total: exercise?.checks?.length || 0,
    all_passed: false,
    error: {
      type: "运行环境错误",
      message: error.message || "Python 运行环境出现异常",
      hint,
      line: null,
      lineText: null,
      traceback: "",
    },
    duration_ms: null,
    environment: true,
  };
  ui.currentResult = synthetic;
  ui.currentFigures = [];
  ui.figuresRestored = false;
  renderResult(synthetic, { environment: true });
}

/* -------------------------------------------------------------------------- */
/* Results                                                                    */
/* -------------------------------------------------------------------------- */

function renderResult(result, { restored = false, environment = false } = {}) {
  const panel = $("#result-panel");
  if (!panel) return;
  const checks = Array.isArray(result.checks) ? result.checks : [];
  const passed = checks.filter((check) => check.passed).length;
  const total = Number(result.total) || checks.length;
  const html = [];

  if (result.error) {
    html.push(renderErrorBlock(result.error, environment));
  }

  if (result.stdout) {
    html.push(`
      <section class="result-block" aria-label="标准输出">
        <div class="block-head">
          <h3>输出</h3>
          <button class="mini-button" type="button" data-action="copy-output">${icon("copy")} 复制</button>
        </div>
        <pre class="terminal-output">${escapeHtml(result.stdout)}</pre>
        ${result.stdout_truncated ? `<p class="output-truncated">输出过长，只保留前 ${CONFIG.OUTPUT_LIMIT.toLocaleString("en-US")} 个字符。</p>` : ""}
      </section>`);
  }

  if (result.stderr) {
    html.push(`
      <details class="result-warnings" ${result.status === "success" ? "" : "open"}>
        <summary>附加提示 / 警告</summary>
        <pre>${escapeHtml(result.stderr)}</pre>
        ${result.stderr_truncated ? `<p class="output-truncated">提示内容过长，已截断。</p>` : ""}
      </details>`);
  }

  if (ui.currentFigures.length) {
    html.push(`
      <section class="result-block" aria-label="运行生成的图表">
        <div class="block-head">
          <h3>图表</h3>
          <span class="block-note">${icon("expand")} 点“查看大图”可放大</span>
        </div>
        <div class="figure-grid">
          ${ui.currentFigures
            .map(
              (_figure, index) => `
                <figure class="result-figure">
                  <button class="figure-open" type="button" data-action="open-figure" data-figure-index="${index}" aria-label="查看第 ${index + 1} 张图的大图">
                    <img data-figure-image="${index}" alt="运行生成的第 ${index + 1} 张图" />
                    <span class="figure-zoom">${icon("expand")} 查看大图</span>
                  </button>
                  <figcaption>
                    <span>图 ${index + 1}</span>
                    <a class="mini-button" data-figure-download="${index}" download="figure-${index + 1}.png" href="#">
                      ${icon("download")} 下载 PNG
                    </a>
                  </figcaption>
                </figure>`,
            )
            .join("")}
        </div>
      </section>`);
  } else if (restored && moduleProducesFigures()) {
    html.push(`
      <p class="restored-figure-note">${icon("expand")} 为节省本地空间，图表不随进度缓存；重新运行即可再次生成。</p>`);
  }

  if (result.status === "success") {
    html.push(renderChecksBlock(checks, passed, total, result));
  } else if (checks.length === 0) {
    html.push(`
      <div class="result-note">
        ${icon("alert")} 先修复这次运行错误。修复后会重新执行，并批改 ${total} 项验收。
      </div>`);
  }

  panel.innerHTML = html.join("");
  hydrateFigures(panel);
}

function moduleProducesFigures() {
  return Array.isArray(ui.exercise?.packages) && ui.exercise.packages.includes("matplotlib");
}

function renderErrorBlock(error, environment) {
  const title = environment ? "运行环境出了点问题" : error.type === "SyntaxError" || error.type === "IndentationError" ? "语法错误" : "运行时报错";
  const line = error.line ? Number(error.line) : null;
  return `
    <section class="result-error" aria-label="${title}">
      <div class="result-error-head">
        <span class="error-mark" aria-hidden="true">${icon("alert")}</span>
        <div>
          <p class="error-eyebrow">${title}${line ? ` · 第 ${line} 行` : ""}</p>
          <h3>${escapeHtml(error.type || "错误")}</h3>
          <p class="error-message">${escapeHtml(error.message || "")}</p>
        </div>
      </div>
      ${error.hint ? `<p class="error-hint">${icon("pin")} ${escapeHtml(error.hint)}</p>` : ""}
      ${
        line
          ? `<div class="error-line-row">
              ${
                error.lineText
                  ? `<code class="error-line-text">${escapeHtml(error.lineText)}</code>`
                  : ""
              }
              <button class="line-jump" type="button" data-action="goto-line" data-line="${line}">
                ${icon("terminal")} 定位到第 ${line} 行
              </button>
            </div>`
          : ""
      }
      ${
        error.traceback
          ? `<details class="traceback"><summary>查看完整报错</summary><pre>${escapeHtml(error.traceback)}</pre></details>`
          : ""
      }
    </section>`;
}

function renderChecksBlock(checks, passed, total, result) {
  const allPassed = Boolean(result.all_passed) && checks.length > 0 && passed === checks.length;
  const items = checks
    .map((check) => {
      const line = check.line ? Number(check.line) : null;
      return `
        <li class="check-item ${check.passed ? "is-pass" : "is-fail"}">
          <span class="check-mark" aria-hidden="true">${icon(check.passed ? "check" : "x")}</span>
          <div class="check-copy">
            <div class="check-head">
              <span class="check-label">${escapeHtml(check.label || "检查项")}</span>
              ${
                !check.passed && line
                  ? `<button class="line-jump line-jump-small" type="button" data-action="goto-line" data-line="${line}">第 ${line} 行</button>`
                  : ""
              }
            </div>
            ${
              check.passed
                ? ""
                : `<p class="check-message">${escapeHtml(check.message || "还未满足要求")}</p>
                   ${check.line && check.lineText ? `<code class="check-line">第 ${check.line} 行：${escapeHtml(check.lineText)}</code>` : ""}
                   ${check.hint ? `<p class="check-hint">${icon("pin")} ${escapeHtml(check.hint)}</p>` : ""}`
            }
          </div>
        </li>`;
    })
    .join("");

  return `
    <section class="result-block checks-block" aria-label="逐项验收">
      <div class="block-head">
        <h3>逐项验收</h3>
        <span class="score-badge ${allPassed ? "is-pass" : ""}">${passed} / ${total}${allPassed ? " · 全部通过" : ""}</span>
      </div>
      <ul class="check-list">${items}</ul>
      ${allPassed ? renderCompletionCard() : ""}
    </section>`;
}

function renderCompletionCard() {
  const next = nextModule(ui.currentModuleId);
  const project = ui.module?.kind === "project";
  const practice = isPracticeModule(ui.module);
  const nextHref = next ? moduleHref(next) : practice ? "#/practice" : "#/home";
  const nextText = next
    ? `${practice ? "下一题" : "下一站"}：${escapeHtml(next.shortTitle)} ${icon("arrow-right")}`
    : `${practice ? "回到练习题库" : "回到学习路径"} ${icon("arrow-right")}`;
  return `
    <div class="completion-card">
      <span class="completion-mark" aria-hidden="true">${icon("check")}</span>
      <div class="completion-copy">
        <strong>${practice ? "这道练习通过了。" : project ? "综合项目完成！" : "这一课通过了。"}</strong>
        <p>${
          practice
            ? "判题结果已保存在当前浏览器，可以继续下一题或回到题库。"
            : project
              ? "读取 → 计算 → 画图 → 导出，这条流水线已经跑通。"
              : "进度已保存在当前浏览器，可以随时回来。"
        }</p>
      </div>
      <a class="btn btn-dark btn-small" href="${nextHref}">${nextText}</a>
    </div>`;
}

function hydrateFigures(root) {
  for (const image of qsa("[data-figure-image]", root)) {
    const index = Number(image.dataset.figureImage);
    const figure = ui.currentFigures[index];
    if (figure) image.src = dataUrl(figure);
  }
  for (const link of qsa("[data-figure-download]", root)) {
    const index = Number(link.dataset.figureDownload);
    const figure = ui.currentFigures[index];
    if (figure) {
      link.href = dataUrl(figure);
      link.download = `figure-${index + 1}.png`;
    }
  }
}

function dataUrl(figure) {
  return `data:${figure.mime || "image/png"};base64,${figure.data}`;
}

function updateStaleNotice() {
  const note = $("#stale-note");
  const submission = ui.currentModuleId ? state.getSubmission(ui.currentModuleId) : null;
  if (!note || !submission?.lastResult || !ui.editor) {
    if (note) note.hidden = true;
    return;
  }
  const lastHash = submission.lastResult.codeHash;
  const currentHash = hashString(ui.editor.getValue());
  note.hidden = !lastHash || lastHash === currentHash;
}

function switchLabTab(tab) {
  ui.activeTab = tab === "notes" ? "notes" : "result";
  const resultTab = $("#tab-result");
  const notesTab = $("#tab-notes");
  const resultPanel = $("#result-panel");
  const notesPanel = $("#notes-panel");
  if (!resultTab || !notesTab || !resultPanel || !notesPanel) return;
  const showNotes = ui.activeTab === "notes";
  resultTab.classList.toggle("is-active", !showNotes);
  notesTab.classList.toggle("is-active", showNotes);
  resultTab.setAttribute("aria-selected", String(!showNotes));
  notesTab.setAttribute("aria-selected", String(showNotes));
  resultPanel.hidden = showNotes;
  notesPanel.hidden = !showNotes;
}

function resetCurrentCode() {
  if (!ui.editor || !ui.exercise) return;
  const accepted = window.confirm("把代码重置为初始模板？代码和上次运行结果会清除，学习进度与笔记保留。");
  if (!accepted) return;
  clearTimeout(codeSaveTimer);
  codeSaveTimer = null;
  pendingCodeSave = null;
  ui.codeDirty = false;
  state.resetCode(ui.currentModuleId);
  if (!state.persist()) reportStorageFailure();
  ui.editor.setValue(ui.exercise.starterCode || "", { notify: false });
  ui.currentResult = null;
  ui.currentFigures = [];
  ui.figuresRestored = false;
  renderEmptyResult();
  switchLabTab("result");
  updateStaleNotice();
  updateRunButton();
  showToast("代码已重置为初始模板。", { tone: "info" });
}

function openFigure(index) {
  const figure = ui.currentFigures[index];
  if (!figure) return;
  const dialog = $("#figure-dialog");
  const body = $("#figure-body");
  if (!dialog || !body) return;
  body.innerHTML = `
    <img src="${dataUrl(figure)}" alt="运行生成的第 ${index + 1} 张图的大图" />
    <div class="figure-actions">
      <span>由 matplotlib 在你的浏览器内生成</span>
      <a class="btn btn-quiet btn-small" download="figure-${index + 1}.png" href="${dataUrl(figure)}">${icon("download")} 下载 PNG</a>
    </div>`;
  if (!dialog.open) dialog.showModal();
}

/* -------------------------------------------------------------------------- */
/* Sidebar actions / dialogs                                                  */
/* -------------------------------------------------------------------------- */

function bindStaticEvents() {
  $("#menu-toggle")?.addEventListener("click", () => {
    if (ui.sidebarOpen) closeSidebar();
    else openSidebar();
  });
  $("#sidebar-backdrop")?.addEventListener("click", closeSidebar);
  $("#course-nav")?.addEventListener("click", (event) => {
    if (event.target.closest("a")) closeSidebar();
  });
  $(".brand-link")?.addEventListener("click", closeSidebar);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && ui.sidebarOpen) closeSidebar();
  });
  window.addEventListener("resize", () => {
    if (window.innerWidth > 1180 && ui.sidebarOpen) closeSidebar();
  });

  $("#runtime-status")?.addEventListener("click", onRuntimeClick);
  $("#open-codebook")?.addEventListener("click", () => openCodebook());
  $("#open-notes")?.addEventListener("click", () => openNotes());

  // The notes textarea is re-created for every lesson, so capture input at the
  // document level rather than binding to one element.
  document.addEventListener("input", (event) => {
    if (event.target instanceof HTMLTextAreaElement && event.target.id === "notes-input") {
      handleNoteInput(event.target.value);
    }
  });

  document.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-action]");
    if (!trigger) return;
    handleAction(trigger, event);
  });
}

async function onRuntimeClick() {
  if (runnerStatus === "failed") {
    if (runnerMessage) showToast(runnerMessage, { tone: "warn", duration: 5000 });
    await retryRunner();
    return;
  }
  if (runnerStatus === "ready") {
    showToast("Python 已在浏览器内就绪；代码不会上传到服务器。", { tone: "success" });
    return;
  }
  if (runnerStatus === "loading") {
    const current = runner?.status === "loading" ? "正在加载 Python 内核…" : "环境正在加载，请稍候。";
    showToast(current, { tone: "info" });
    return;
  }
  showToast("代码正在运行，结果马上出来。", { tone: "info" });
}

function bindDialogEvents() {
  for (const dialog of $$("dialog")) {
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener("close", () => {
      if (dialog.id === "figure-dialog") {
        const body = $("#figure-body");
        if (body) body.innerHTML = "";
      }
    });
  }
  document.addEventListener("click", (event) => {
    const closer = event.target.closest("[data-close-dialog]");
    if (closer) closer.closest("dialog")?.close();
  });
  $("#codebook-panel")?.addEventListener("submit", handleSnippetSubmit);
  $("#notes-drawer-panel")?.addEventListener("click", (event) => {
    if (event.target.closest("a")) $("#notes-dialog")?.close();
  });
}

async function handleAction(trigger, event) {
  const action = trigger.dataset.action;
  switch (action) {
    case "retry-practice":
      await loadPractice();
      await showPracticeBank();
      break;
    case "run-code":
      await runCurrent();
      break;
    case "reset-code":
      resetCurrentCode();
      break;
    case "save-snippet":
      openCodebook({ compose: true, prefill: autoSnippetTitle() });
      break;
    case "switch-tab":
      switchLabTab(trigger.dataset.tab);
      break;
    case "goto-line": {
      const line = Number(trigger.dataset.line);
      if (ui.editor && line) {
        ui.editor.gotoLine(line);
        if (window.matchMedia("(max-width: 960px)").matches) {
          $("#editor-host")?.scrollIntoView({ behavior: "auto", block: "start" });
        }
      }
      break;
    }
    case "copy-output":
      await copyText(ui.currentResult?.stdout || "");
      showToast("输出已复制。", { tone: "success" });
      break;
    case "copy-solution":
      await copyText(ui.exercise?.solution || "");
      showToast("参考解已复制。", { tone: "success" });
      break;
    case "open-figure":
      openFigure(Number(trigger.dataset.figureIndex));
      break;
    case "scroll-to-lab":
      $("#lab")?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "start",
      });
      break;
    case "retry-route":
      await retryCurrentRoute();
      break;
    case "reload-page":
      window.location.reload();
      break;
    case "copy-snippet": {
      const snippet = findSnippet(trigger.dataset.snippetId);
      if (snippet) {
        const ok = await copyText(snippet.code);
        showToast(ok ? "代码片段已复制。" : "复制失败，请手动选中代码复制。", { tone: ok ? "success" : "warn" });
      }
      break;
    }
    case "insert-snippet": {
      const snippet = findSnippet(trigger.dataset.snippetId);
      if (!snippet) break;
      if (!ui.editor) {
        showToast("先打开任意一课，再把片段插入编辑器。", { tone: "info" });
        break;
      }
      $("#codebook-dialog")?.close();
      ui.editor.insertText(snippet.code);
      ui.editor.focus();
      showToast("片段已插入当前光标位置。", { tone: "success" });
      break;
    }
    case "delete-snippet": {
      const snippet = findSnippet(trigger.dataset.snippetId);
      if (!snippet) break;
      if (!window.confirm(`删除代码片段“${snippet.title}”？`)) break;
      state.removeSnippet(snippet.id);
      if (!state.persist()) reportStorageFailure();
      renderCodebook();
      showToast("片段已删除。", { tone: "info" });
      break;
    }
    default:
      break;
  }
}

async function retryCurrentRoute() {
  const route = parseRoute();
  if (route.type === "module" && courseState.byId.has(route.id)) {
    contentCache.delete(route.id);
    await showModule(route.id, { scrollY: 0 });
  } else {
    await showHome();
  }
}

/* -------------------------------------------------------------------------- */
/* Codebook drawer                                                            */
/* -------------------------------------------------------------------------- */

function autoSnippetTitle() {
  if (!ui.module || !ui.exercise) return "代码片段";
  return truncate(`${ui.module.label} · ${ui.exercise.title || "随堂任务"}`, 56);
}

function findSnippet(id) {
  return state.data.snippets.find((snippet) => snippet.id === id) || null;
}

function openCodebook({ compose = false, prefill = "" } = {}) {
  ui.codebookPrefill = compose ? prefill : "";
  renderCodebook({ compose });
  const dialog = $("#codebook-dialog");
  if (!dialog.open) dialog.showModal();
  if (compose) {
    requestAnimationFrame(() => {
      const input = $("#snippet-title");
      if (input && !input.disabled) {
        input.focus();
        input.select();
      }
    });
  }
}

function renderCodebook({ compose = false } = {}) {
  const panel = $("#codebook-panel");
  if (!panel) return;
  const snippets = state.data.snippets;
  const hasEditor = Boolean(ui.editor);
  const titleValue = ui.codebookPrefill || "";
  ui.codebookPrefill = "";
  const sourceName = (snippet) => {
    const module = snippet.moduleId ? courseState.byId.get(snippet.moduleId) : null;
    return module ? `${module.label} · ${module.shortTitle}` : "未关联课程";
  };

  const list = snippets.length
    ? snippets
        .map(
          (snippet) => `
            <article class="snippet-card" data-snippet-id="${escapeHtml(snippet.id)}">
              <div class="snippet-head">
                <div>
                  <h3>${escapeHtml(snippet.title)}</h3>
                  <p>${escapeHtml(sourceName(snippet))} · ${formatDateTime(snippet.createdAt)}</p>
                </div>
                <button class="icon-button icon-button-small" type="button" data-action="delete-snippet" data-snippet-id="${escapeHtml(
                  snippet.id,
                )}" aria-label="删除片段 ${escapeHtml(snippet.title)}" title="删除片段">
                  ${icon("trash")}
                </button>
              </div>
              <pre class="snippet-preview"><code>${escapeHtml(truncate(snippet.code, 360))}</code></pre>
              <div class="snippet-actions">
                <button class="btn btn-dark btn-small" type="button" data-action="insert-snippet" data-snippet-id="${escapeHtml(
                  snippet.id,
                )}" ${hasEditor ? "" : "disabled"}>
                  ${icon("plus")} 插入光标处
                </button>
                <button class="btn btn-quiet btn-small" type="button" data-action="copy-snippet" data-snippet-id="${escapeHtml(
                  snippet.id,
                )}">
                  ${icon("copy")} 复制
                </button>
              </div>
            </article>`,
        )
        .join("")
    : `<div class="drawer-empty">
         <div class="drawer-empty-mark" aria-hidden="true">${icon("bookmark")}</div>
         <strong>还没有代码片段</strong>
         <p>把当前编辑器里的代码存下来，之后可以在任何一课里插入或复制。</p>
       </div>`;

  panel.innerHTML = `
    <div class="drawer-head">
      <div>
        <p class="eyebrow">CODEBOOK</p>
        <h2 id="codebook-title">代码本</h2>
        <p class="drawer-subtitle">保存在此浏览器的代码片段，共 ${snippets.length} 条</p>
      </div>
      <button class="icon-button" type="button" data-close-dialog aria-label="关闭代码本">
        ${icon("close")}
      </button>
    </div>
    <div class="drawer-body">
      <form class="snippet-form" id="snippet-form">
        <label for="snippet-title">把当前编辑器代码存为片段</label>
        <div class="snippet-form-row">
          <input id="snippet-title" name="title" type="text" maxlength="60" placeholder="片段标题，例如：Cpk 计算模板" value="${escapeHtml(
            titleValue,
          )}" ${hasEditor ? "" : "disabled"} autocomplete="off" />
          <button class="btn btn-primary btn-small" type="submit" ${hasEditor ? "" : "disabled"}>
            ${icon("bookmark")} 保存
          </button>
        </div>
        <p class="form-hint">${
          hasEditor ? "只保存当前编辑器里的代码，不会上传到任何地方。" : "先打开任意一课，等编辑器出现后再回来保存片段。"
        }</p>
      </form>
      <div class="drawer-list">${list}</div>
    </div>
    <div class="drawer-foot">${icon("bookmark")} 代码本存在 localStorage 中；清理浏览器数据会一并清除。</div>`;
  if (compose) {
    const active = panel.querySelector(".snippet-form");
    active?.classList.add("is-highlighted");
  }
}

function handleSnippetSubmit(event) {
  if (!event.target.closest("#snippet-form")) return;
  event.preventDefault();
  if (!ui.editor) {
    showToast("先打开任意一课，再保存代码片段。", { tone: "info" });
    return;
  }
  const titleInput = $("#snippet-title");
  const title = titleInput?.value.trim() || autoSnippetTitle();
  const snippet = state.addSnippet({
    title,
    code: ui.editor.getValue(),
    moduleId: ui.currentModuleId,
  });
  if (!state.persist()) reportStorageFailure();
  renderCodebook();
  showToast(`已保存片段“${snippet.title}”。`, { tone: "success" });
  const input = $("#snippet-title");
  input?.focus();
}

/* -------------------------------------------------------------------------- */
/* Notes drawer                                                               */
/* -------------------------------------------------------------------------- */

function openNotes() {
  renderNotes();
  const dialog = $("#notes-dialog");
  if (!dialog.open) dialog.showModal();
}

function renderNotes() {
  const panel = $("#notes-drawer-panel");
  if (!panel) return;
  const entries = [...modules(), ...practiceItems()]
    .map((module) => ({ module, note: state.data.notes[module.id] }))
    .filter(({ note }) => note?.text?.trim());

  const list = entries.length
    ? entries
        .map(
          ({ module, note }) => `
            <article class="note-card">
              <p class="note-source">${escapeHtml(module.label)} · ${escapeHtml(module.shortTitle)}</p>
              <pre class="note-preview">${escapeHtml(note.text)}</pre>
              <div class="note-foot">
                <span>${note.updatedAt ? `保存于 ${formatDateTime(note.updatedAt)}` : ""}</span>
                <a class="text-link" href="${moduleHref(module)}">打开课程编辑 ${icon("arrow-right")}</a>
              </div>
            </article>`,
        )
        .join("")
    : `<div class="drawer-empty">
         <div class="drawer-empty-mark" aria-hidden="true">${icon("note")}</div>
         <strong>还没有笔记</strong>
         <p>打开任意一课或一道练习题，切到实验区的笔记标签，写下你的理解或踩坑记录。它会自动保存在这里。</p>
       </div>`;

  panel.innerHTML = `
    <div class="drawer-head">
      <div>
        <p class="eyebrow">NOTEBOOK</p>
        <h2 id="notes-title">我的笔记</h2>
        <p class="drawer-subtitle">${entries.length} 篇笔记 · 只保存在当前浏览器</p>
      </div>
      <button class="icon-button" type="button" data-close-dialog aria-label="关闭笔记">
        ${icon("close")}
      </button>
    </div>
    <div class="drawer-body">
      <div class="drawer-list">${list}</div>
    </div>
    <div class="drawer-foot">${icon("note")} 笔记在各课 / 练习题的笔记标签里编辑，改动会自动保存。</div>`;
}

/* -------------------------------------------------------------------------- */
/* Toasts                                                                     */
/* -------------------------------------------------------------------------- */

function showToast(message, { tone = "info", duration = 3400 } = {}) {
  const region = $("#toast-region");
  if (!region) return;
  while (region.children.length >= 3) region.firstElementChild?.remove();
  const toast = document.createElement("div");
  toast.className = `toast toast-${tone}`;
  toast.setAttribute("role", "status");
  const mark = document.createElement("span");
  mark.className = "toast-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.innerHTML =
    tone === "success"
      ? icon("check")
      : tone === "warn" || tone === "error"
        ? icon("alert")
        : icon("terminal");
  const text = document.createElement("span");
  text.textContent = message;
  toast.append(mark, text);
  region.append(toast);
  requestAnimationFrame(() => toast.classList.add("is-visible"));
  window.setTimeout(() => {
    toast.classList.remove("is-visible");
    window.setTimeout(() => toast.remove(), 240);
  }, duration);
}

/* Start after every module-level const used by the async boot sequence exists. */
bootstrap();
