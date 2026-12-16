/**
 * Main-thread controller for the Pyodide worker. It separates package-loading
 * time from execution time, and enforces the execution deadline by terminating
 * the worker (then bringing a fresh one up in the background).
 */
export class PythonRunner {
  constructor({ indexUrl, baseUrl, dataFiles, timeouts, onStatus = () => {} }) {
    this.indexUrl = indexUrl.endsWith("/") ? indexUrl : `${indexUrl}/`;
    this.baseUrl = new URL(".", baseUrl || document.baseURI).href;
    this.dataFiles = Array.isArray(dataFiles) ? dataFiles : [];
    this.timeouts = timeouts;
    this.onStatus = onStatus;

    this.worker = null;
    this.status = "idle";
    this.initPromise = null;
    this.initDeferred = null;
    this.initTimer = null;
    this.pending = null;
    this.prepTimer = null;
    this.execTimer = null;
    this.runSeq = 0;
  }

  #emit(state, message, extra = {}) {
    try {
      this.onStatus({ state, message, ...extra });
    } catch (error) {
      console.error("Runner status handler failed", error);
    }
  }

  #error(message, code) {
    const error = new Error(message);
    error.code = code;
    return error;
  }

  #clearTimer(name) {
    if (this[name]) {
      clearTimeout(this[name]);
      this[name] = null;
    }
  }

  #teardownWorker() {
    if (!this.worker) return;
    this.worker.onmessage = null;
    this.worker.onerror = null;
    this.worker.terminate();
    this.worker = null;
  }

  #spawnWorker() {
    const worker = new Worker(new URL("./py-worker.js", import.meta.url), { type: "module" });
    worker.onmessage = (event) => this.#onMessage(event.data || {});
    worker.onerror = (event) => this.#onWorkerError(event);
    this.worker = worker;
    worker.postMessage({
      type: "init",
      indexUrl: this.indexUrl,
      baseUrl: this.baseUrl,
      dataFiles: this.dataFiles,
    });
  }

  /** Resolves when Pyodide and the grading harness are ready. */
  init() {
    if (this.status === "ready") return Promise.resolve();
    if (this.status === "loading" && this.initPromise) return this.initPromise;

    this.#clearTimer("initTimer");
    this.#teardownWorker();
    this.initPromise = null;
    this.initDeferred = null;
    this.status = "loading";
    this.#emit("loading", "正在加载 Python 环境…");

    this.initPromise = new Promise((resolve, reject) => {
      this.initDeferred = { resolve, reject };
    });
    this.#spawnWorker();
    this.initTimer = setTimeout(() => {
      this.#failInit(
        this.#error(
          `加载 Python 环境超时（超过 ${Math.round(this.timeouts.init / 1000)} 秒）。请检查网络后重试。`,
          "init-timeout",
        ),
      );
    }, this.timeouts.init);
    return this.initPromise;
  }

  #onMessage(message) {
    switch (message.type) {
      case "init-status":
        if (this.status === "loading") this.#emit("loading", message.message || "正在加载 Python 环境…");
        break;
      case "init-ready":
        this.#onInitReady();
        break;
      case "init-error":
        this.#failInit(this.#error(message.message || "Python 环境初始化失败。", "init-error"));
        break;
      case "run-status":
        this.#onRunStatus(message);
        break;
      case "result":
        this.#onResult(message);
        break;
      case "run-error":
        this.#onRunError(message);
        break;
      default:
        break;
    }
  }

  #onInitReady() {
    this.#clearTimer("initTimer");
    const deferred = this.initDeferred;
    this.initDeferred = null;
    this.initPromise = null;
    this.status = "ready";
    this.#emit("ready", "Python 就绪");
    deferred?.resolve();
  }

  #failInit(error) {
    this.#clearTimer("initTimer");
    const deferred = this.initDeferred;
    this.initDeferred = null;
    this.initPromise = null;
    this.#teardownWorker();
    this.status = "failed";
    this.#emit("failed", error.message, { code: error.code || "init-error" });
    deferred?.reject(error);
  }

  #onRunStatus(message) {
    const pending = this.pending;
    if (!pending || pending.id !== message.id) return;

    if (message.phase === "preparing") {
      this.status = "preparing";
      this.#emit("preparing", message.message || "正在准备运行库…");
      return;
    }
    if (message.phase === "running") {
      this.#clearTimer("prepTimer");
      this.status = "running";
      this.#emit("running", "正在运行代码…");
      this.#clearTimer("execTimer");
      this.execTimer = setTimeout(() => {
        this.#failPending(
          this.#error(
            `运行超时（超过 ${Math.round(this.timeouts.execution / 1000)} 秒），已强制停止。检查代码里是否有死循环，或一次处理了过大的数据。`,
            "timeout",
          ),
          { restart: true },
        );
      }, this.timeouts.execution);
    }
  }

  #onResult(message) {
    const pending = this.pending;
    if (!pending || pending.id !== message.id) return;
    this.#clearTimer("prepTimer");
    this.#clearTimer("execTimer");
    this.pending = null;
    this.status = "ready";
    this.#emit("ready", "Python 就绪");
    pending.resolve(message.result);
  }

  #onRunError(message) {
    const pending = this.pending;
    if (!pending || pending.id !== message.id) return;
    const error = this.#error(message.message || "运行器内部错误。", message.stage || "run-error");
    // A failed package download leaves a healthy worker behind. Other failures
    // are safer to recover from by starting a fresh interpreter.
    this.#failPending(error, { restart: message.stage !== "packages" });
  }

  #failPending(error, { restart = false } = {}) {
    const pending = this.pending;
    this.pending = null;
    this.#clearTimer("prepTimer");
    this.#clearTimer("execTimer");

    if (restart) {
      this.#teardownWorker();
      this.status = "loading";
      this.initPromise = null;
      this.initDeferred = null;
      this.#emit("loading", "Python 内核正在重启，请稍候…");
      // A background restart; failures are surfaced through #failInit.
      this.init().catch(() => {});
    } else {
      this.status = "ready";
      this.#emit("ready", "Python 就绪");
    }
    pending?.reject(error);
  }

  #onWorkerError(event) {
    const detail = event?.message ? `：${event.message}` : "";
    const message = `Python 内核异常退出${detail}`;
    event?.preventDefault?.();
    if (this.initDeferred) {
      this.#failInit(this.#error(message, "worker-error"));
      return;
    }
    if (this.pending) {
      this.#failPending(this.#error(message, "worker-error"), { restart: true });
      return;
    }
    if (this.status !== "failed") {
      this.#teardownWorker();
      this.status = "failed";
      this.#emit("failed", message, { code: "worker-error" });
    }
  }

  /** Runs one submission. The caller must wait for init() / ready first. */
  run({ code, checks = [], packages = [] }) {
    if (this.pending) {
      return Promise.reject(this.#error("上一段代码还在运行，请稍候。", "busy"));
    }
    if (this.status !== "ready" || !this.worker) {
      return Promise.reject(this.#error("Python 环境尚未就绪。", "not-ready"));
    }

    const id = ++this.runSeq;
    return new Promise((resolve, reject) => {
      this.pending = { id, resolve, reject };
      this.status = "preparing";
      this.#emit("preparing", "正在检查运行环境…");
      this.worker.postMessage({
        type: "run",
        id,
        code: String(code ?? ""),
        checks,
        packages,
      });
      this.prepTimer = setTimeout(() => {
        this.#failPending(
          this.#error(
            `加载运行库超时（超过 ${Math.round(this.timeouts.packages / 1000)} 秒）。可能是网络较慢，请稍后重试。`,
            "package-timeout",
          ),
          { restart: true },
        );
      }, this.timeouts.packages);
    });
  }

  /** Stop the worker and release timers (used on page unload). */
  dispose() {
    this.#clearTimer("initTimer");
    this.#clearTimer("prepTimer");
    this.#clearTimer("execTimer");
    this.#teardownWorker();
    this.pending = null;
    this.status = "idle";
  }
}

