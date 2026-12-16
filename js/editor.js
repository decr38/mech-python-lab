import { qs } from "./utils.js";

/**
 * A dependency-free code editor: a monospaced textarea, a synced line-number
 * gutter, indentation helpers, and jump-to-line support for grading feedback.
 */
export class CodeEditor {
  constructor({ host, value = "", ariaLabel = "Python 代码编辑器", onChange = () => {}, onRun = () => {} }) {
    this.host = host;
    this.onChange = onChange;
    this.onRun = onRun;
    this.escapeArmed = false;
    this.lineHeight = 22;

    host.innerHTML = `
      <div class="editor-shell">
        <div class="editor-topline">
          <span class="file-chip">exercise.py</span>
          <span class="editor-hint">Tab 缩进 · Ctrl + Enter 运行</span>
        </div>
        <div class="editor-body">
          <div class="editor-gutter" aria-hidden="true"></div>
          <textarea
            class="editor-input"
            wrap="off"
            spellcheck="false"
            autocapitalize="off"
            autocomplete="off"
            autocorrect="off"
          ></textarea>
        </div>
        <div class="editor-status">
          <span class="editor-position">第 1 行</span>
          <span class="editor-note">按 Esc 后再按 Tab 可移出编辑器</span>
        </div>
      </div>`;

    this.textarea = qs("textarea", host);
    this.textarea.setAttribute("aria-label", ariaLabel);
    this.gutter = qs(".editor-gutter", host);
    this.position = qs(".editor-position", host);
    this.#bind();
    this.setValue(value);
    requestAnimationFrame(() => {
      const computed = Number.parseFloat(getComputedStyle(this.textarea).lineHeight);
      if (Number.isFinite(computed) && computed > 0) this.lineHeight = computed;
    });
  }

  #bind() {
    const ta = this.textarea;
    ta.addEventListener("input", () => {
      this.refreshGutter();
      this.onChange(ta.value);
    });
    ta.addEventListener("scroll", () => {
      this.gutter.scrollTop = ta.scrollTop;
    });
    ta.addEventListener("click", () => this.refreshGutter());
    ta.addEventListener("keyup", () => this.refreshGutter());
    ta.addEventListener("select", () => this.refreshGutter());
    ta.addEventListener("blur", () => {
      this.escapeArmed = false;
    });
    ta.addEventListener("keydown", (event) => this.#onKeydown(event));
  }

  #onKeydown(event) {
    const ta = this.textarea;
    const mod = event.ctrlKey || event.metaKey;

    if (event.key === "Escape") {
      this.escapeArmed = true;
      return;
    }
    if (event.key === "Tab" && this.escapeArmed) {
      this.escapeArmed = false;
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      this.#indentSelection(event.shiftKey);
      return;
    }
    if (event.key === "Enter" && !mod) {
      if (ta.selectionStart !== ta.selectionEnd) return;
      event.preventDefault();
      const before = ta.value.slice(0, ta.selectionStart);
      const line = before.slice(before.lastIndexOf("\n") + 1);
      const indent = line.match(/^[ \t]*/)?.[0] || "";
      const extra = line.trimEnd().endsWith(":") ? "    " : "";
      this.#replaceRange(ta.selectionStart, ta.selectionEnd, `\n${indent}${extra}`);
      return;
    }
    if (event.key === "Enter" && mod) {
      event.preventDefault();
      this.onRun();
    }
  }

  #replaceRange(start, end, text, selection = "end") {
    const ta = this.textarea;
    ta.setRangeText(text, start, end, selection);
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    ta.focus();
  }

  #indentSelection(outdent) {
    const ta = this.textarea;
    const value = ta.value;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;

    if (start === end) {
      if (!outdent) {
        this.#replaceRange(start, start, "    ");
        return;
      }
      const lineStart = value.lastIndexOf("\n", start - 1) + 1;
      const segment = value.slice(lineStart, start);
      const trailing = segment.match(/ {1,4}$/);
      if (trailing) this.#replaceRange(start - trailing[0].length, start, "");
      return;
    }

    const firstLineStart = value.lastIndexOf("\n", start - 1) + 1;
    let lastLineEnd = value.indexOf("\n", end);
    if (lastLineEnd === -1) lastLineEnd = value.length;
    const block = value.slice(firstLineStart, lastLineEnd);
    const lines = block.split("\n");
    const changed = outdent
      ? lines.map((line) => line.replace(/^( {1,4}|\t)/, ""))
      : lines.map((line) => `    ${line}`);
    const nextBlock = changed.join("\n");
    this.#replaceRange(firstLineStart, lastLineEnd, nextBlock, "select");
    ta.setSelectionRange(firstLineStart, firstLineStart + nextBlock.length);
    this.refreshGutter();
  }

  #lineOfIndex(index) {
    return this.textarea.value.slice(0, index).split("\n").length;
  }

  setValue(value, { notify = false, resetScroll = true } = {}) {
    this.textarea.value = String(value ?? "");
    if (resetScroll) {
      this.textarea.scrollTop = 0;
      this.textarea.scrollLeft = 0;
    }
    this.refreshGutter();
    if (notify) this.onChange(this.textarea.value);
  }

  getValue() {
    return this.textarea.value;
  }

  focus() {
    this.textarea.focus();
  }

  refreshGutter() {
    const ta = this.textarea;
    const lineCount = ta.value.split("\n").length;
    const activeLine = this.#lineOfIndex(ta.selectionStart);
    let html = "";
    for (let line = 1; line <= lineCount; line += 1) {
      html += `<span class="${line === activeLine ? "is-active" : ""}">${line}</span>`;
    }
    this.gutter.innerHTML = html;
    this.gutter.scrollTop = ta.scrollTop;
    this.position.textContent = `第 ${activeLine} 行 · 共 ${lineCount} 行`;
  }

  /** Selects a 1-based line and scrolls it into view. Used by feedback links. */
  gotoLine(lineNumber) {
    const ta = this.textarea;
    const lines = ta.value.split("\n");
    const target = Math.min(Math.max(1, Number(lineNumber) || 1), lines.length);
    let start = 0;
    for (let i = 0; i < target - 1; i += 1) start += lines[i].length + 1;
    ta.focus();
    ta.setSelectionRange(start, start + lines[target - 1].length);
    const top = (target - 1) * this.lineHeight;
    const viewTop = ta.scrollTop;
    const viewBottom = viewTop + ta.clientHeight - this.lineHeight * 1.5;
    if (top < viewTop + this.lineHeight || top > viewBottom) {
      ta.scrollTop = Math.max(0, top - ta.clientHeight * 0.35);
    }
    this.refreshGutter();
  }

  /** Inserts a saved snippet at the caret, keeping surrounding lines intact. */
  insertText(text) {
    const ta = this.textarea;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const before = ta.value.slice(0, start);
    const after = ta.value.slice(end);
    let insertion = String(text ?? "");
    if (before && !before.endsWith("\n")) insertion = `\n${insertion}`;
    if (after && !after.startsWith("\n")) insertion = `${insertion}\n`;
    this.#replaceRange(start, end, insertion);
    this.refreshGutter();
  }
}
