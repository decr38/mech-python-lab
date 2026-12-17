import { CONFIG } from "./config.js";
import { hashString, uniqueId } from "./utils.js";

function freshState() {
  return {
    version: 1,
    progress: {},
    practiceProgress: {},
    submissions: {},
    notes: {},
    snippets: [],
    lastLocation: null,
  };
}

function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function sanitizeLoaded(parsed) {
  const base = freshState();
  if (!parsed || typeof parsed !== "object" || parsed.version !== 1) return base;

  const progress = {};
  for (const [id, item] of Object.entries(asObject(parsed.progress))) {
    if (item && item.completed === true) {
      progress[id] = {
        completed: true,
        completedAt: typeof item.completedAt === "string" ? item.completedAt : null,
      };
    }
  }

  const practiceProgress = {};
  for (const [id, item] of Object.entries(asObject(parsed.practiceProgress))) {
    if (item && item.completed === true) {
      practiceProgress[id] = {
        completed: true,
        completedAt: typeof item.completedAt === "string" ? item.completedAt : null,
      };
    }
  }

  const submissions = {};
  for (const [id, item] of Object.entries(asObject(parsed.submissions))) {
    if (!item || typeof item !== "object") continue;
    const entry = {};
    if (typeof item.code === "string") entry.code = item.code;
    if (typeof item.lastRunAt === "string") entry.lastRunAt = item.lastRunAt;
    if (typeof item.passedCount === "number") entry.passedCount = item.passedCount;
    if (typeof item.total === "number") entry.total = item.total;
    if (Array.isArray(item.checks)) entry.checks = item.checks;
    if (item.lastResult && typeof item.lastResult === "object") {
      entry.lastResult = item.lastResult;
    }
    submissions[id] = entry;
  }

  const notes = {};
  for (const [id, item] of Object.entries(asObject(parsed.notes))) {
    if (item && typeof item.text === "string") {
      notes[id] = {
        text: item.text,
        updatedAt: typeof item.updatedAt === "string" ? item.updatedAt : null,
      };
    }
  }

  const snippets = (Array.isArray(parsed.snippets) ? parsed.snippets : [])
    .filter((item) => item && typeof item.code === "string")
    .map((item) => ({
      id: typeof item.id === "string" ? item.id : uniqueId("snip"),
      title: typeof item.title === "string" && item.title.trim() ? item.title.trim() : "未命名片段",
      code: item.code,
      moduleId: typeof item.moduleId === "string" ? item.moduleId : null,
      createdAt: typeof item.createdAt === "string" ? item.createdAt : new Date().toISOString(),
    }));

  const last = parsed.lastLocation;
  const lastLocation =
    last && typeof last === "object" && typeof last.moduleId === "string"
      ? {
          moduleId: last.moduleId,
          scrollY: Number.isFinite(last.scrollY) ? Math.max(0, last.scrollY) : 0,
          updatedAt: typeof last.updatedAt === "string" ? last.updatedAt : null,
        }
      : null;

  return { version: 1, progress, practiceProgress, submissions, notes, snippets, lastLocation };
}

/**
 * All durable learner data lives in one localStorage key. No accounts, no
 * network sync, and no learner code is ever sent to a server.
 */
export class LearningState {
  constructor(storage = window.localStorage) {
    this.storage = storage;
    this.writeFailed = false;
    this.loadFailed = false;
    this.data = this.#load();
  }

  #load() {
    try {
      const raw = this.storage.getItem(CONFIG.STORAGE_KEY);
      if (!raw) return freshState();
      return sanitizeLoaded(JSON.parse(raw));
    } catch {
      this.loadFailed = true;
      return freshState();
    }
  }

  /** @returns {boolean} false when the browser refuses to persist the data. */
  persist() {
    try {
      this.storage.setItem(CONFIG.STORAGE_KEY, JSON.stringify(this.data));
      this.writeFailed = false;
      return true;
    } catch {
      this.writeFailed = true;
      return false;
    }
  }

  isComplete(moduleId) {
    return this.data.progress[moduleId]?.completed === true;
  }

  completedCount() {
    return Object.values(this.data.progress).filter((item) => item?.completed).length;
  }

  markComplete(moduleId) {
    if (this.isComplete(moduleId)) return false;
    this.data.progress[moduleId] = { completed: true, completedAt: new Date().toISOString() };
    return true;
  }

  isPracticeComplete(questionId) {
    return this.data.practiceProgress?.[questionId]?.completed === true;
  }

  markPracticeComplete(questionId) {
    if (this.isPracticeComplete(questionId)) return false;
    this.data.practiceProgress = this.data.practiceProgress || {};
    this.data.practiceProgress[questionId] = { completed: true, completedAt: new Date().toISOString() };
    return true;
  }

  getSubmission(moduleId) {
    return this.data.submissions[moduleId] || null;
  }

  saveCode(moduleId, code) {
    const entry = this.data.submissions[moduleId] || {};
    this.data.submissions[moduleId] = {
      ...entry,
      code,
      codeHash: hashString(code),
    };
  }

  /**
   * Persists a run snapshot. Figure data URLs are intentionally excluded so
   * the local-storage quota is not exhausted by images.
   */
  saveRun(moduleId, ranCode, result, passedCount, total, checks) {
    const entry = this.data.submissions[moduleId] || {};
    // The editor may still be edited while a run is in flight. Keep the latest
    // saved code, but remember which code hash actually produced the result so
    // the UI can mark those results as stale.
    const retainedCode = typeof entry.code === "string" ? entry.code : ranCode;
    const snapshot = {
      status: result.status,
      stdout: typeof result.stdout === "string" ? result.stdout.slice(0, CONFIG.OUTPUT_LIMIT) : "",
      stderr: typeof result.stderr === "string" ? result.stderr.slice(0, 6000) : "",
      stdoutTruncated: Boolean(result.stdout_truncated),
      error: result.error || null,
      passed: passedCount,
      total,
      all_passed: Boolean(result.all_passed),
      checks: checks.slice(0, 30),
      duration_ms: result.duration_ms || null,
      codeHash: hashString(ranCode),
      ranAt: new Date().toISOString(),
    };
    this.data.submissions[moduleId] = {
      ...entry,
      code: retainedCode,
      codeHash: hashString(retainedCode),
      lastRunAt: snapshot.ranAt,
      passedCount,
      total,
      checks,
      lastResult: snapshot,
    };
  }

  /** Clears the learner's code and last run, but keeps progress and notes. */
  resetCode(moduleId) {
    delete this.data.submissions[moduleId];
  }

  getNote(moduleId) {
    return this.data.notes[moduleId]?.text || "";
  }

  setNote(moduleId, text) {
    this.data.notes[moduleId] = { text, updatedAt: new Date().toISOString() };
  }

  addSnippet({ title, code, moduleId }) {
    const snippet = {
      id: uniqueId("snip"),
      title: title.trim() || "未命名片段",
      code,
      moduleId: moduleId || null,
      createdAt: new Date().toISOString(),
    };
    this.data.snippets.unshift(snippet);
    return snippet;
  }

  removeSnippet(id) {
    this.data.snippets = this.data.snippets.filter((item) => item.id !== id);
  }

  setLastLocation(moduleId, scrollY) {
    this.data.lastLocation = {
      moduleId,
      scrollY: Math.max(0, Math.round(scrollY || 0)),
      updatedAt: new Date().toISOString(),
    };
  }
}
