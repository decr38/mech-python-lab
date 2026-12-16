/**
 * Web Worker that owns Pyodide. Running learner code here gives the page two
 * important guarantees: the UI never freezes, and a hung submission can be
 * stopped for real by terminating the worker from the main thread.
 */

const PACKAGE_ORDER = ["numpy", "pandas", "matplotlib", "openpyxl"];
const WHEELS = [
  "vendor/wheels/et_xmlfile-2.0.0-py3-none-any.whl",
  "vendor/wheels/openpyxl-3.1.5-py2.py3-none-any.whl",
];

const runtime = {
  pyodide: null,
  baseUrl: null,
  indexUrl: null,
  dataFiles: [],
};
const loadedPackages = new Set();
let queue = Promise.resolve();

self.addEventListener("message", (event) => {
  const message = event.data || {};
  queue = queue.then(() => dispatch(message)).catch((error) => {
    // Last-resort reporting. Normal handler failures are reported more
    // specifically inside initialize() / run().
    if (message.type === "init") {
      self.postMessage({
        type: "init-error",
        stage: "internal",
        message: `Python 环境初始化失败：${errorText(error)}`,
      });
    } else if (message.id) {
      self.postMessage({
        type: "run-error",
        id: message.id,
        stage: "internal",
        message: `运行器内部错误：${errorText(error)}`,
      });
    }
  });
});

async function dispatch(message) {
  if (message.type === "init") {
    await initialize(message);
  } else if (message.type === "run") {
    await run(message);
  }
}

function errorText(error) {
  if (!error) return "未知错误";
  return error.message ? String(error.message) : String(error);
}

function postInitStatus(phase, message) {
  self.postMessage({ type: "init-status", phase, message });
}

function postRunStatus(id, phase, message) {
  self.postMessage({ type: "run-status", id, phase, message });
}

async function initialize(message) {
  const stage = { key: "core", file: null };
  try {
    runtime.baseUrl = new URL(".", message.baseUrl).href;
    runtime.indexUrl = message.indexUrl.endsWith("/") ? message.indexUrl : `${message.indexUrl}/`;
    runtime.dataFiles = Array.isArray(message.dataFiles) ? message.dataFiles : [];
    loadedPackages.clear();

    postInitStatus("core", "正在下载 Python 内核（首次约 10 MB）…");
    const moduleUrl = `${runtime.indexUrl}pyodide.mjs`;
    const pyodideModule = await import(/* @vite-ignore */ moduleUrl);
    runtime.pyodide = await pyodideModule.loadPyodide({ indexURL: runtime.indexUrl });

    stage.key = "harness";
    postInitStatus("harness", "正在装载批改引擎…");
    const harnessUrl = new URL("./harness.py", import.meta.url).href;
    const harnessResponse = await fetch(harnessUrl);
    if (!harnessResponse.ok) {
      throw new Error(`无法读取 harness.py（HTTP ${harnessResponse.status}）`);
    }
    const harnessSource = await harnessResponse.text();
    await runtime.pyodide.runPythonAsync(harnessSource);
    await runtime.pyodide.runPythonAsync(`
import os
os.environ["MPLBACKEND"] = "Agg"
os.makedirs("/work", exist_ok=True)
os.makedirs("/work/outputs", exist_ok=True)
`);

    stage.key = "data";
    postInitStatus("data", "正在准备练习数据…");
    for (const file of runtime.dataFiles) {
      stage.file = file;
      const clean = String(file).replaceAll("\\", "/").replace(/^\/+/, "");
      if (!clean || clean.split("/").includes("..")) {
        throw new Error(`非法数据路径：${file}`);
      }
      const response = await fetch(new URL(clean, runtime.baseUrl).href);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}，文件 ${clean}`);
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      const destination = `/work/${clean}`;
      const directory = destination.slice(0, destination.lastIndexOf("/"));
      runtime.pyodide.FS.mkdirTree(directory);
      runtime.pyodide.FS.writeFile(destination, bytes);
    }
    runtime.pyodide.FS.mkdirTree("/work/outputs");
    self.postMessage({ type: "init-ready" });
  } catch (error) {
    const label =
      stage.key === "core"
        ? "无法加载 Python 内核。请检查网络或 CDN 是否可访问"
        : stage.key === "harness"
          ? "无法加载批改引擎"
          : stage.key === "data"
            ? `无法加载练习数据 ${stage.file || ""}`
            : "初始化失败";
    self.postMessage({
      type: "init-error",
      stage: stage.key,
      message: `${label}：${errorText(error)}`,
    });
  }
}

function detectPackages(code, listed) {
  const found = new Set(
    (Array.isArray(listed) ? listed : []).filter((name) => PACKAGE_ORDER.includes(name)),
  );
  const source = String(code || "");
  const imports = [
    ["numpy", /\b(?:import|from)\s+numpy\b/],
    ["pandas", /\b(?:import|from)\s+pandas\b/],
    ["matplotlib", /\b(?:import|from)\s+matplotlib\b/],
    ["openpyxl", /\b(?:import|from)\s+openpyxl\b/],
  ];
  for (const [name, pattern] of imports) {
    if (pattern.test(source)) found.add(name);
  }
  if (/\b(?:read_excel|to_excel|ExcelFile|ExcelWriter)\b/.test(source)) {
    found.add("pandas");
    found.add("openpyxl");
  }
  return PACKAGE_ORDER.filter((name) => found.has(name));
}

async function ensurePackages(names) {
  const builtin = names.filter((name) => name !== "openpyxl" && !loadedPackages.has(name));
  if (builtin.length) {
    await runtime.pyodide.loadPackage(builtin);
    for (const name of builtin) loadedPackages.add(name);
  }
  if (names.includes("openpyxl") && !loadedPackages.has("openpyxl")) {
    await installOpenpyxl();
  }
}

async function installOpenpyxl() {
  // openpyxl is pure Python but is not part of the Pyodide distribution.
  // Installing the two locally served wheels avoids a runtime trip to PyPI.
  await runtime.pyodide.loadPackage("micropip");
  const wheelUrls = WHEELS.map((path) => new URL(path, runtime.baseUrl).href);
  runtime.pyodide.globals.set("_mech_wheel_urls_json", JSON.stringify(wheelUrls));
  await runtime.pyodide.runPythonAsync(`
import json
import micropip

await micropip.install(json.loads(_mech_wheel_urls_json), deps=False)
import openpyxl
`);
  loadedPackages.add("openpyxl");
}

async function run(message) {
  let stage = "packages";
  try {
    if (!runtime.pyodide) throw new Error("Python 内核尚未初始化。");
    const packages = detectPackages(message.code, message.packages);
    if (packages.length) {
      postRunStatus(
        message.id,
        "preparing",
        `正在准备 ${packages.join(" / ")}（首次需要下载，稍等几秒）…`,
      );
      await ensurePackages(packages);
    }

    stage = "execute";
    postRunStatus(message.id, "running", "正在运行代码…");
    runtime.pyodide.globals.set(
      "_mech_payload",
      JSON.stringify({ code: message.code || "", checks: message.checks || [] }),
    );
    const raw = await runtime.pyodide.runPythonAsync("run_submission(_mech_payload)");
    const result = JSON.parse(raw);
    self.postMessage({ type: "result", id: message.id, result });
  } catch (error) {
    self.postMessage({
      type: "run-error",
      id: message.id,
      stage,
      message: errorText(error),
    });
  }
}

