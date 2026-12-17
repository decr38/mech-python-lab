/**
 * Zero-dependency syntax/config check for the static site.
 * Run with: node tests/check_syntax.mjs
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const jsDir = path.join(root, "js");
const jsFiles = readdirSync(jsDir)
  .filter((name) => name.endsWith(".js"))
  .map((name) => path.join(jsDir, name));

let failed = false;
for (const file of jsFiles) {
  const result = spawnSync(process.execPath, ["--check", file], { stdio: "inherit" });
  if (result.status !== 0) {
    failed = true;
    console.error(`Syntax check failed: ${path.relative(root, file)}`);
  }
}

function walk(directory) {
  const output = [];
  for (const name of readdirSync(directory)) {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) output.push(...walk(full));
    else if (full.endsWith(".json")) output.push(full);
  }
  return output;
}

const jsonFiles = walk(path.join(root, "content"));
jsonFiles.push(path.join(root, "package.json"));
for (const file of jsonFiles) {
  try {
    JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    failed = true;
    console.error(`Invalid JSON: ${path.relative(root, file)} — ${error.message}`);
  }
}

const manifest = JSON.parse(readFileSync(path.join(root, "content", "course.json"), "utf8"));
for (const module of manifest.modules) {
  for (const field of ["file", "exercise"]) {
    const target = path.join(root, "content", module[field]);
    try {
      if (!statSync(target).isFile()) throw new Error("not a file");
    } catch {
      failed = true;
      console.error(`Missing content target: ${module.id} ${field} -> ${module[field]}`);
    }
  }
}

if (manifest.outline) {
  const target = path.join(root, "content", manifest.outline);
  try {
    if (!statSync(target).isFile()) throw new Error("not a file");
  } catch {
    failed = true;
    console.error(`Missing outline target: ${manifest.outline}`);
  }
}

if (manifest.practice) {
  for (const field of ["bank", "grading", "rules"]) {
    const relative = manifest.practice[field];
    if (!relative) {
      failed = true;
      console.error(`Missing practice config field: ${field}`);
      continue;
    }
    const target = path.join(root, "content", relative);
    try {
      if (!statSync(target).isFile()) throw new Error("not a file");
    } catch {
      failed = true;
      console.error(`Missing practice content target: ${field} -> ${relative}`);
    }
  }
  try {
    const bank = JSON.parse(readFileSync(path.join(root, "content", manifest.practice.bank), "utf8"));
    const grading = JSON.parse(readFileSync(path.join(root, "content", manifest.practice.grading), "utf8"));
    const bankIds = new Set(bank.map((question) => question.id));
    const gradingIds = new Set(Object.keys(grading));
    if (bankIds.size !== bank.length) {
      failed = true;
      console.error("Practice bank has duplicate question ids.");
    }
    for (const id of bankIds) {
      if (!gradingIds.has(id)) {
        failed = true;
        console.error(`Practice question has no grading config: ${id}`);
      }
    }
    for (const id of gradingIds) {
      if (!bankIds.has(id)) {
        failed = true;
        console.error(`Grading config has no bank question: ${id}`);
      }
    }
  } catch (error) {
    failed = true;
    console.error(`Practice bank validation failed: ${error.message}`);
  }
}

if (failed) {
  process.exitCode = 1;
} else {
  console.log(
    `Syntax check passed: ${jsFiles.length} JS modules, ${jsonFiles.length} JSON files, ${manifest.modules.length} modules, ${manifest.practice ? "practice bank present" : "no practice bank"}.`,
  );
}
