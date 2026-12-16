import { marked } from "../vendor/marked.esm.js";
import { copyText } from "./utils.js";

marked.setOptions({ gfm: true, breaks: false });

/**
 * Renders trusted, repository-owned Markdown into a container. Raw HTML in the
 * Markdown is allowed for small layout helpers; do not pass user-authored
 * Markdown through this function without sanitising it first.
 */
export function renderMarkdown(container, markdown) {
  container.innerHTML = marked.parse(markdown);

  for (const link of container.querySelectorAll("a[href]")) {
    const href = link.getAttribute("href") || "";
    if (/^https?:\/\//i.test(href)) {
      link.setAttribute("target", "_blank");
      link.setAttribute("rel", "noopener noreferrer");
    }
  }

  for (const table of container.querySelectorAll("table")) {
    if (table.parentElement?.classList.contains("table-wrap")) continue;
    const wrap = document.createElement("div");
    wrap.className = "table-wrap";
    table.replaceWith(wrap);
    wrap.append(table);
  }

  for (const pre of container.querySelectorAll("pre")) {
    const code = pre.querySelector("code");
    if (!code || pre.querySelector(".code-copy")) continue;

    const languageClass = Array.from(code.classList).find((name) => name.startsWith("language-"));
    if (languageClass) {
      const label = document.createElement("span");
      label.className = "code-label";
      label.textContent = languageClass.replace("language-", "");
      pre.append(label);
    }

    const source = code.innerText;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "code-copy";
    button.textContent = "复制";
    button.setAttribute("aria-label", "复制这段代码");
    button.addEventListener("click", async () => {
      const ok = await copyText(source);
      button.textContent = ok ? "已复制" : "复制失败";
      button.dataset.state = ok ? "done" : "failed";
      window.setTimeout(() => {
        button.textContent = "复制";
        delete button.dataset.state;
      }, 1600);
    });
    pre.append(button);
  }
}

export function renderInlineMarkdown(container, markdown) {
  container.innerHTML = marked.parseInline(markdown);
}

